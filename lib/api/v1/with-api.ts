import { createHash, randomUUID } from 'node:crypto';
import { after, NextResponse, type NextRequest } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { z } from 'zod';
import { getServiceDbForFirm } from '@/lib/tenancy/service-db';
import { findFirmIdByHost, getFirmConfig } from '@/lib/firm/config';
import { resolveFeature } from '@/lib/firm/features';
import { getClientIP, logAppAudit } from '@/lib/audit';
import { absoluteAppUrl, appBaseUrl } from '@/lib/app-url';
import { effectiveScopes, scopeCovers } from '@/lib/apps/scopes';
import { apiFeatureFor } from '@/lib/apps/api-feature';
import { bearerToken, hashToken, parseToken } from '@/lib/api/tokens';
import type { EndpointDefinition } from './endpoint';
import { parsePaging, type PageRequest } from './paging';
import { ApiProblem, problemBody, type ProblemCode, type ProblemDetail } from './problem';
import { principalOffered, resolveToken, type ResolvedToken } from './resolve-token';
import { clientForPrincipal } from './principal-session';
import { claimsRecordScope, decideRecordScope, recordScopeOf } from './record-scope';

/*
 * Every /api/v1 handler is `withApi(endpoint, handler)`
 * (docs/rfcs/0001-implementation-spec.md, 0.4 and D3). Before the handler
 * runs, this:
 *
 *   1. reads `Authorization: Bearer lmx_…` and checks its checksum, with no
 *      database read. Cookies are never read here, so there is no session to
 *      ride and nothing to forge across sites;
 *   2. resolves the token (one RPC): unknown, revoked, expired, an installation
 *      not active, a blocked app or a deactivated account each refuse;
 *   3. refuses unless the firm still has what the app rides on installed (the
 *      Developer API, or Connected apps), and a host mapped to another firm (421);
 *   4. checks the endpoint's scope against the key's scopes and what the firm
 *      grants now;
 *   5. spends one call against the firm's per-minute ceilings;
 *   6. validates the query and body, and replays a write it has already done
 *      under the same Idempotency-Key;
 *   7. hands the handler a client that is the app's service account under
 *      RLS. The handler never sees the token behind it, and neither does the
 *      app: no JWT is ever in a response.
 *
 * Errors are problem+json with a stable code; every response carries a
 * request id, `Cache-Control: no-store` and, once a call is spent, the
 * RateLimit headers.
 */

export interface ApiContext {
  firmId: string;
  /** The app's service account, under RLS. Never stamps firm_id: every insert does. */
  db: SupabaseClient;
  requestId: string;
  ip: string;
  app: { id: string; name: string; installationId: string };
  key: { id: string; prefix: string; expiresAt: string };
  /** What this call may use: every scope both the key and the firm's grant cover (`effectiveScopes`). */
  scopes: string[];
  principal: { id: string; kind: 'service' | 'delegate'; role: string | null };
  /** Record a write or a download in the firm's audit log, as this app. */
  audit(entry: { entityType: string; entityId?: string; entityName?: string; action: string; fieldChanged?: string; newValue?: string }): void;
}

type Infer<T> = [NonNullable<T>] extends [z.ZodType] ? z.infer<NonNullable<T>> : Record<string, never>;

export interface ApiInput<E extends EndpointDefinition> {
  params: Record<string, string>;
  query: Infer<E['query']>;
  body: Infer<E['body']>;
  page: PageRequest;
}

/** A reply other than the endpoint's usual status and JSON body. */
export class ApiReply {
  constructor(readonly status: number, readonly body: unknown, readonly location?: string) {}
}

export const redirectTo = (url: string) => new ApiReply(302, null, url);

type RouteContext = { params: Promise<Record<string, string>> };

const PAGING_KEYS = new Set(['limit', 'cursor', 'updated_since']);

function json(status: number, body: unknown, headers: Record<string, string>): NextResponse {
  return new NextResponse(body === null ? null : JSON.stringify(body), {
    status,
    headers: { ...headers, ...(body === null ? {} : { 'Content-Type': 'application/json' }) },
  });
}

function problem(code: ProblemCode, requestId: string, headers: Record<string, string>, extra?: ProblemDetail): NextResponse {
  const body = problemBody(code, requestId, extra);
  return new NextResponse(JSON.stringify(body), {
    status: body.status,
    headers: { ...headers, 'Content-Type': 'application/problem+json' },
  });
}

function pointers(error: z.ZodError, root: string): { pointer: string; detail: string }[] {
  return error.issues.map((i) => ({ pointer: `${root}/${i.path.map(String).join('/')}`.replace(/\/$/, '') || '/', detail: i.message }));
}

/**
 * The platform's own address (APP_BASE_URL) belongs to no firm's front door,
 * even when an operator has mapped it in firm_domains: every firm's key works
 * there. Any other host mapped to a firm takes only that firm's keys.
 */
function isPlatformHost(host: string | null): boolean {
  if (!host) return false;
  try {
    return new URL(appBaseUrl()).hostname.toLowerCase() === host.toLowerCase().split(':')[0];
  } catch {
    return false;
  }
}

/** The token's state, as the problem it amounts to, or null when it may be used. */
function tokenProblem(t: ResolvedToken): ProblemCode | null {
  // A key, or a connected app's access token. A code or a refresh token is never a bearer.
  if (t.kind !== 'api_key' && t.kind !== 'access') return 'token_invalid';
  if (t.revokedAt) return 'token_revoked';
  if (new Date(t.expiresAt).getTime() <= Date.now()) return 'token_expired';
  if (t.installationStatus === 'removed' || !t.principal.active || !principalOffered(t)) return 'token_revoked';
  if (t.installationStatus !== 'active' || t.blocked) return 'app_suspended';
  return null;
}

export function withApi<E extends EndpointDefinition>(
  endpoint: E,
  handler: (ctx: ApiContext, input: ApiInput<E>) => Promise<unknown>,
): (req: NextRequest, context: RouteContext) => Promise<NextResponse> {
  return async (req, context) => {
    const requestId = randomUUID();
    const base: Record<string, string> = { 'Cache-Control': 'no-store', 'X-Request-Id': requestId };
    try {
      return await run(endpoint, handler, req, context, requestId, base);
    } catch (err) {
      // An infrastructure failure outside the handler (the token RPC, the
      // session mint) is still a problem+json answer with its request id.
      console.error(`[api/v1] ${endpoint.method} ${endpoint.path} failed outside its handler:`, err instanceof Error ? err.message : err);
      return problem('internal_error', requestId, base);
    }
  };
}

async function run<E extends EndpointDefinition>(
  endpoint: E,
  handler: (ctx: ApiContext, input: ApiInput<E>) => Promise<unknown>,
  req: NextRequest,
  context: RouteContext,
  requestId: string,
  base: Record<string, string>,
): Promise<NextResponse> {
  const route = `${endpoint.method} ${endpoint.path}`;
  // Read the body first, whatever comes of the call: answering a POST
  // before its body is consumed leaves the client mid-write.
  const bodyText = endpoint.body ? await req.text().catch(() => '') : '';

  // 1. The key, by its shape alone.
  const raw = bearerToken(req.headers.get('authorization'));
  const parsed = parseToken(raw);
  if (!parsed.ok) {
    return problem('token_malformed', requestId, { ...base, 'WWW-Authenticate': 'Bearer realm="lumilex"' });
  }

  // 2. What it is.
  const token = await resolveToken(hashToken(parsed.raw));
  if (!token) return problem('token_invalid', requestId, base);
  const refused = tokenProblem(token);
  if (refused) return problem(refused, requestId, base);
  const firmId = token.firmId;

  // 3. The firm still runs what the app rides on (the Developer API for its
  // own apps, Connected apps for outside ones), and this is the firm's address.
  const host = req.headers.get('host');
  const [feature, hostFirm] = await Promise.all([
    resolveFeature(firmId, apiFeatureFor(token.installationKind)),
    host ? findFirmIdByHost(host) : Promise.resolve(null),
  ]);
  if (!feature.available) {
    return problem(feature.reason === 'blocked_on_instance' ? 'app_suspended' : 'app_not_installed', requestId, base);
  }
  if (hostFirm && hostFirm !== firmId && !isPlatformHost(host)) return problem('misdirected_host', requestId, base);

  // 4. The scope: the key's own, within what the firm grants now. A scope
  // only the app's waiting manifest asks for is the firm's to approve, so the
  // answer says where.
  const scopes: string[] = effectiveScopes(token.scopes, token.grantedScopes);
  if (endpoint.scope !== 'authenticated') {
    const waiting = !!token.pendingScopes && scopeCovers(token.pendingScopes, endpoint.scope) && !scopeCovers(token.grantedScopes, endpoint.scope);
    if (!scopeCovers(token.scopes, endpoint.scope) && !waiting) {
      return problem('scope_missing', requestId, base, { required_scope: endpoint.scope });
    }
    if (waiting || !scopeCovers(token.grantedScopes, endpoint.scope)) {
      return problem('scope_not_granted', requestId, base, {
        required_scope: endpoint.scope,
        consent_url: absoluteAppUrl(`/dashboard/apps/${token.appId}`),
      });
    }
  }

  // 5. One call against the ceilings.
  const firm = await getFirmConfig(firmId);
  const limits = firm.apiLimits;
  const scoped = getServiceDbForFirm(firmId);
  const { data: spent, error: spendError } = await scoped.rpc('consume_api_call', {
    p_firm_id: firmId,
    p_token_id: token.tokenId,
    p_route: route,
    p_per_key: limits.perKeyPerMinute,
    p_per_firm: limits.perFirmPerMinute,
    p_per_route: endpoint.content ? limits.contentPerMinute : null,
  });
  if (spendError) {
    console.error('[api/v1] consume_api_call failed:', spendError.message);
    return problem('internal_error', requestId, base);
  }
  const allowance = (Array.isArray(spent) ? spent[0] : spent) as { allowed: boolean; remaining: number; reset_at: string };
  const resetIn = Math.max(1, Math.ceil((new Date(allowance.reset_at).getTime() - Date.now()) / 1000));
  const limited: Record<string, string> = {
    ...base,
    'RateLimit-Limit': String(endpoint.content ? Math.min(limits.perKeyPerMinute, limits.contentPerMinute) : limits.perKeyPerMinute),
    'RateLimit-Remaining': String(Math.max(0, allowance.remaining)),
    'RateLimit-Reset': String(resetIn),
  };

  const minute = new Date();
  const ip = getClientIP(req);
  const finish = (res: NextResponse): NextResponse => {
    const status = res.status;
    after(async () => {
      await scoped.from('api_tokens').update({ last_used_at: new Date().toISOString(), last_used_ip: ip }).eq('id', token.tokenId);
      if (status >= 400) {
        await scoped.rpc('note_api_error', {
          p_firm_id: firmId, p_token_id: token.tokenId, p_route: route, p_minute: minute.toISOString(),
        });
      }
    });
    return res;
  };

  if (!allowance.allowed) {
    return finish(problem('rate_limited', requestId, { ...limited, 'Retry-After': String(resetIn) }, { retry_after: resetIn }));
  }

  // 6. The input.
  const url = new URL(req.url);
  const errors: { pointer: string; detail: string }[] = [];
  let page: PageRequest = { limit: 50, after: null, updatedSince: null };
  if (endpoint.paged) {
    const paging = parsePaging(url.searchParams);
    if (paging.ok) page = paging.page;
    else errors.push(...paging.problems);
    if (endpoint.paged === 'no_updated_since' && page.updatedSince) {
      errors.push({ pointer: '/updated_since', detail: 'this list does not take updated_since' });
    }
  }
  let query: unknown = {};
  if (endpoint.query) {
    const raw = Object.fromEntries([...url.searchParams].filter(([k]) => !PAGING_KEYS.has(k)));
    const q = endpoint.query.safeParse(raw);
    if (q.success) query = q.data;
    else errors.push(...pointers(q.error, ''));
  }
  let body: unknown = {};
  if (endpoint.body) {
    let value: unknown;
    try {
      value = bodyText ? JSON.parse(bodyText) : {};
    } catch {
      errors.push({ pointer: '', detail: 'the body is not JSON' });
    }
    if (value !== undefined) {
      const b = endpoint.body.safeParse(value);
      if (b.success) body = b.data;
      else errors.push(...pointers(b.error, ''));
    }
  }
  const routeParams = await context.params;
  const params: Record<string, string> = {};
  for (const [k, v] of Object.entries(routeParams ?? {})) {
    if (typeof v !== 'string' || v.length === 0 || v.length > 200) errors.push({ pointer: `/${k}`, detail: 'not a valid id' });
    else params[k] = v;
  }
  if (errors.length > 0) return finish(problem('validation_failed', requestId, limited, { errors }));

  const idempotencyKey = endpoint.method === 'GET' ? null : req.headers.get('idempotency-key');
  const requestHash = createHash('sha256').update(`${route}\n${JSON.stringify(params)}\n${bodyText}`).digest('hex');
  if (idempotencyKey) {
    if (idempotencyKey.length > 200) {
      return finish(problem('validation_failed', requestId, limited, { errors: [{ pointer: '/Idempotency-Key', detail: 'at most 200 characters' }] }));
    }
    // Reserve the key before the write runs (status 0 = still running), so
    // a retry that arrives while the first request is in flight waits for
    // it instead of writing a second time.
    const { data: reserved, error: reserveError } = await scoped
      .from('api_idempotency_keys')
      .upsert(
        { firm_id: firmId, token_id: token.tokenId, key: idempotencyKey, request_sha256: requestHash, status: 0, body: null },
        { onConflict: 'firm_id,token_id,key', ignoreDuplicates: true },
      )
      .select('key');
    if (reserveError) throw new Error(`api_idempotency_keys reserve failed: ${reserveError.message}`);
    if (!reserved || reserved.length === 0) {
      const { data: seen, error: seenError } = await scoped
        .from('api_idempotency_keys')
        .select('request_sha256, status, body')
        .eq('token_id', token.tokenId)
        .eq('key', idempotencyKey)
        .maybeSingle();
      if (seenError) throw new Error(`api_idempotency_keys read failed: ${seenError.message}`);
      if (!seen) return finish(problem('idempotency_in_progress', requestId, { ...limited, 'Retry-After': '1' }));
      if (seen.request_sha256 !== requestHash) return finish(problem('idempotency_conflict', requestId, limited));
      if ((seen.status as number) === 0) {
        return finish(problem('idempotency_in_progress', requestId, { ...limited, 'Retry-After': '1' }));
      }
      return finish(json(seen.status as number, seen.body ?? null, { ...limited, 'Idempotent-Replayed': 'true' }));
    }
  }
  const releaseKey = async () => {
    if (!idempotencyKey) return;
    await scoped.from('api_idempotency_keys').delete().eq('token_id', token.tokenId).eq('key', idempotencyKey);
  };

  // 7. As the app's service account.
  const db = await clientForPrincipal(firmId, { id: token.principal.id, authUserId: token.principal.authUserId })
    .catch(async (err: unknown) => {
      await releaseKey();
      throw err;
    });
  if (!db) {
    console.error('[api/v1] no session for principal', token.principal.id);
    await releaseKey();
    return finish(problem('internal_error', requestId, limited));
  }
  // A panel's token reaches the one record it was opened beside, read-only.
  if (claimsRecordScope(token.meta)) {
    const scope = recordScopeOf(token.meta);
    const decision = scope
      ? decideRecordScope({
          rules: endpoint.recordScope, scope, method: endpoint.method, params, query: Object.fromEntries(url.searchParams),
        })
      : { ok: false as const };
    if (decision.ok === 'lookup') {
      const { data: owner, error: ownerError } = await db.from(decision.table).select(decision.column).eq(decision.key, decision.id).maybeSingle();
      if (ownerError && ownerError.code !== '22P02') {
        console.error(`[api/v1] record scope lookup on ${decision.table} failed:`, ownerError.message);
        return finish(problem('internal_error', requestId, limited));
      }
      if (!owner) return finish(problem('not_found', requestId, limited));
      if ((owner as unknown as Record<string, unknown>)[decision.column] !== scope!.id) return finish(problem('record_out_of_scope', requestId, limited));
    } else if (!decision.ok) {
      await releaseKey();
      return finish(problem('record_out_of_scope', requestId, limited));
    }
  }

  const appName = token.principal.name.replace(/\s*\(app\)$/, '');
  const ctx: ApiContext = {
    firmId,
    db,
    requestId,
    ip,
    app: { id: token.appId, name: appName, installationId: token.installationId },
    key: { id: token.tokenId, prefix: token.prefix, expiresAt: token.expiresAt },
    scopes,
    principal: { id: token.principal.id, kind: token.principal.kind, role: token.principal.role },
    audit: (entry) =>
      logAppAudit({
        firmId,
        appId: token.appId,
        installationId: token.installationId,
        tokenId: token.tokenId,
        principalId: token.principal.id,
        appName,
        ipAddress: ip,
        ...entry,
      }),
  };

  let res: NextResponse;
  try {
    const result = await handler(ctx, { params, query, body, page } as ApiInput<E>);
    if (result instanceof ApiReply) {
      res = result.location
        ? new NextResponse(null, { status: result.status, headers: { ...limited, Location: result.location } })
        : json(result.status, result.body, limited);
    } else {
      res = json(endpoint.status ?? 200, result, limited);
    }
  } catch (err) {
    if (err instanceof ApiProblem) {
      res = problem(err.code, requestId, limited, err.extra);
    } else {
      console.error(`[api/v1] ${route} failed:`, err instanceof Error ? err.message : err);
      res = problem('internal_error', requestId, limited);
    }
  }

  if (idempotencyKey) {
    if (res.status < 500) {
      const stored = res.status === 302 ? null : await res.clone().json().catch(() => null);
      await scoped
        .from('api_idempotency_keys')
        .update({ status: res.status, body: stored })
        .eq('token_id', token.tokenId)
        .eq('key', idempotencyKey);
    } else {
      // A failure on our side did not happen as far as the client is
      // concerned: the same key may be retried.
      await releaseKey();
    }
  }
  return finish(res);
}
