import { logAppAudit } from '@/lib/audit';
import { absoluteAppUrl } from '@/lib/app-url';
import { resolveFeature } from '@/lib/firm/features';
import { effectiveScopes } from '@/lib/apps/scopes';
import { hashToken, parseToken } from '@/lib/api/tokens';
import { principalOffered, resolveToken, type ResolvedToken } from '@/lib/api/v1/resolve-token';
import { checkRateLimit } from '@/lib/rate-limit';
import { consumeSharedLimit, rateLimitHeaders } from '@/lib/rate-limit-shared';
import { verifyClientAssertion } from './client-assertion';
import { verifierMatches } from './pkce';
import { exchangeToken, revokeFamily, revokeTokenById } from './tokens';
import { handleTokenExchange, TOKEN_EXCHANGE } from './token-exchange';

/*
 * The token and revocation endpoints (docs/rfcs/0001-implementation-spec.md,
 * G3; RFC 6749 §3.2 and §6, RFC 7009). The caller brings no session: the
 * code or token names its installation (a firm-resolution lookup through
 * resolve_app_token), the client proves it is that installation's app with a
 * signed assertion, and only then is anything spent.
 *
 *   authorization_code  the code once, its redirect exactly, its PKCE verifier.
 *                       A code seen twice revokes everything it led to.
 *   refresh_token       rotates: the old one is spent, a new pair issued within
 *                       what the firm grants now. A spent one seen again
 *                       revokes the family, logged with the address it came from.
 *   token-exchange      a panel's context for a five-minute token that reads
 *                       one record as its viewer (token-exchange.ts).
 */

export interface TokenReply {
  status: number;
  body: Record<string, unknown>;
  headers?: Record<string, string>;
}

const err = (status: number, error: string, description: string): TokenReply => ({
  status,
  body: { error, error_description: description },
});
const invalidGrant = (d = 'The code or token is not valid.') => err(400, 'invalid_grant', d);
const invalidClient = () => err(401, 'invalid_client', 'Client authentication failed.');

/**
 * Per address, before any installation is known: counted in this process
 * (lib/rate-limit.ts), since there is no firm to file it under yet.
 */
const PER_IP = { limit: 60, windowSeconds: 60 };
/**
 * Per installation, once the client has proved it is the installation's app:
 * counted in the firm's `rate_limit_ledger`, so it holds across every server
 * instance. Spent only after the assertion, so a leaked code or refresh token
 * without the app's key cannot use up the app's budget; until then the caller
 * is held by the per-address limit alone.
 */
export const TOKEN_LIMIT_PER_INSTALLATION = { limit: 120, windowSeconds: 60 };

function audit(t: ResolvedToken, ip: string, action: string, newValue?: unknown): void {
  logAppAudit({
    firmId: t.firmId,
    appId: t.appId,
    installationId: t.installationId,
    tokenId: t.tokenId,
    principalId: t.principal.id,
    appName: t.principal.name,
    ipAddress: ip,
    entityType: 'OAuthToken',
    entityId: t.familyId ?? t.tokenId,
    action,
    newValue: newValue === undefined ? undefined : JSON.stringify(newValue),
  });
}

/** Whether the token's installation, app and account may still be issued anything. */
async function stillGrantable(t: ResolvedToken): Promise<boolean> {
  if (t.installationKind !== 'connected' || t.installationStatus !== 'active' || t.blocked || !t.principal.active) return false;
  if (!principalOffered(t)) return false;
  return (await resolveFeature(t.firmId, 'connected_apps')).available;
}

async function lookup(raw: string | null, kind: 'auth_code' | 'refresh'): Promise<ResolvedToken | null> {
  const parsed = parseToken(raw);
  if (!parsed.ok || parsed.kind !== kind) return null;
  const t = await resolveToken(hashToken(parsed.raw));
  return t && t.kind === kind ? t : null;
}

/**
 * Spend the code or refresh token and issue the new pair, in one transaction
 * under the family's lock (exchange_oauth_token). Losing the race to spend it
 * means it was used twice: the family is revoked, the pair the winner got
 * with it.
 */
async function issue(t: ResolvedToken, ip: string, action: string): Promise<TokenReply> {
  const scopes = effectiveScopes(t.scopes, t.grantedScopes);
  if (scopes.length === 0 || !t.familyId) return invalidGrant('Nothing is granted any more.');
  const result = await exchangeToken({ firmId: t.firmId, tokenId: t.tokenId, scopes, createdBy: t.principal.id });
  if (!result.spent) {
    audit(t, ip, 'reuse_detected', { kind: t.kind, revoked: result.revoked });
    return invalidGrant();
  }
  const pair = result.pair;
  audit(t, ip, action, { scopes, principal: t.principal.kind });
  return {
    status: 200,
    body: {
      access_token: pair.access,
      token_type: 'Bearer',
      expires_in: pair.accessExpiresIn,
      refresh_token: pair.refresh,
      scope: scopes.join(' '),
      installation: { id: t.installationId, api_base: absoluteAppUrl('/api/v1') },
    },
  };
}

export async function handleTokenRequest(form: URLSearchParams, ip: string): Promise<TokenReply> {
  const byIp = checkRateLimit(`oauth-token:ip:${ip}`, PER_IP);
  if (!byIp.allowed) return { ...err(429, 'rate_limited', 'Too many requests.'), headers: rateLimitHeaders(byIp, PER_IP.limit, Date.now()) };
  const grantType = form.get('grant_type');
  if (grantType === TOKEN_EXCHANGE) return handleTokenExchange(form, ip);
  if (grantType !== 'authorization_code' && grantType !== 'refresh_token') {
    return err(400, 'unsupported_grant_type', 'Only authorization_code, refresh_token and token-exchange.');
  }
  const t = grantType === 'authorization_code'
    ? await lookup(form.get('code'), 'auth_code')
    : await lookup(form.get('refresh_token'), 'refresh');
  if (!t) return invalidGrant();
  return answer(t, form, ip, grantType);
}

async function answer(
  t: ResolvedToken,
  form: URLSearchParams,
  ip: string,
  grantType: 'authorization_code' | 'refresh_token',
): Promise<TokenReply> {
  const client = await verifyClientAssertion({
    firmId: t.firmId,
    installationId: t.installationId,
    appId: t.appId,
    assertionType: form.get('client_assertion_type'),
    assertion: form.get('client_assertion'),
    clientId: form.get('client_id'),
  });
  if (!client.ok) return invalidClient();

  const spent = await consumeSharedLimit(t.firmId, `oauth-token:client:${t.installationId}`, TOKEN_LIMIT_PER_INSTALLATION);
  const headers = rateLimitHeaders(spent, TOKEN_LIMIT_PER_INSTALLATION.limit, Date.now());
  if (!spent.allowed) return { ...err(429, 'rate_limited', 'Too many requests.'), headers };
  const reply = await grant(t, form, ip, grantType);
  return { ...reply, headers: { ...reply.headers, ...headers } };
}

async function grant(
  t: ResolvedToken,
  form: URLSearchParams,
  ip: string,
  grantType: 'authorization_code' | 'refresh_token',
): Promise<TokenReply> {
  if (t.revokedAt) return invalidGrant();
  if (t.usedAt) {
    // A second use: someone else holds a copy. Stop everything it led to.
    const revoked = t.familyId ? await revokeFamily(t.firmId, t.familyId, 'reuse_detected') : 0;
    audit(t, ip, 'reuse_detected', { kind: t.kind, revoked });
    return invalidGrant();
  }
  if (new Date(t.expiresAt).getTime() <= Date.now()) return invalidGrant('The code or token has expired.');
  if (!(await stillGrantable(t))) return invalidGrant('The app is no longer installed, or its access was switched off.');

  if (grantType === 'authorization_code') {
    const redirect = typeof t.meta.redirect_uri === 'string' ? t.meta.redirect_uri : null;
    const challenge = typeof t.meta.code_challenge === 'string' ? t.meta.code_challenge : null;
    if (!redirect || form.get('redirect_uri') !== redirect) return invalidGrant('The redirect_uri is not the one the code was sent to.');
    if (!challenge || !verifierMatches(form.get('code_verifier') ?? '', challenge)) return invalidGrant('The code_verifier does not match.');
  }

  return issue(t, ip, grantType === 'authorization_code' ? 'token_issued' : 'token_refreshed');
}

/**
 * RFC 7009. Always 200: whether the token existed, belonged to this client or
 * was already revoked is nobody's business but the instance's. A refresh
 * token takes its whole family with it. Not rate limited: a client revoking
 * its tokens must never be told to wait, and a token that fails its checksum
 * is answered before any database read.
 */
export async function handleRevokeRequest(form: URLSearchParams, ip: string): Promise<TokenReply> {
  const ok: TokenReply = { status: 200, body: {} };
  const raw = form.get('token');
  const parsed = parseToken(raw);
  if (!parsed.ok || (parsed.kind !== 'access' && parsed.kind !== 'refresh')) return ok;
  const t = await resolveToken(hashToken(parsed.raw));
  if (!t || t.installationKind !== 'connected') return ok;
  const client = await verifyClientAssertion({
    firmId: t.firmId,
    installationId: t.installationId,
    appId: t.appId,
    assertionType: form.get('client_assertion_type'),
    assertion: form.get('client_assertion'),
    clientId: form.get('client_id'),
  });
  if (!client.ok || t.revokedAt) return ok;
  if (t.kind === 'refresh' && t.familyId) await revokeFamily(t.firmId, t.familyId, 'revoked_by_client');
  else await revokeTokenById(t.firmId, t.tokenId, t.principal.id, 'revoked_by_client');
  audit(t, ip, 'token_revoked', { kind: t.kind });
  return ok;
}
