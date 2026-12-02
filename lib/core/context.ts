import type { SupabaseClient } from '@supabase/supabase-js';
import type { Session } from '@/lib/session';
import type { ApiContext } from '@/lib/api/v1/with-api';
import { ApiProblem } from '@/lib/api/v1/problem';
import { appById } from '@/lib/apps/registry';
import { isScope, manifestScopes, scopeCovers, type Scope } from '@/lib/apps/scopes';

/*
 * Who is asking lib/core for something, and what they may reach
 * (docs/rfcs/0001-implementation-spec.md, F3). The system services in
 * lib/core take one of these and nothing else: the same function serves a
 * person working in a built-in app and an app calling /api/v1, with the same
 * DTOs and the same scopes.
 *
 * `db` is always an authed client — the person's own JWT, or the app's
 * service account — so RLS decides the rows either way. lib/core never builds
 * a client of its own (scripts/audit-core-boundary.ts).
 */

export type CoreActor =
  | { kind: 'person'; personId: string; name: string; role: Session['user']['role'] }
  | { kind: 'app'; principalId: string; installationId: string; appId: string; appName: string; tokenId: string };

export interface CoreContext {
  firmId: string;
  /** Authed: the person's or the app principal's. Never stamps firm_id; every insert in lib/core does. */
  db: SupabaseClient;
  /** For a person, what the app they are working in declares; for an app, what its key may use now. */
  scopes: ReadonlySet<Scope>;
  actor: CoreActor;
  /** For the audit row. */
  ip: string | null;
}

/** The call needs a scope the caller lacks, which /api/v1 answers with 403 `scope_missing`. */
export class ScopeError extends ApiProblem {
  constructor(readonly scope: Scope) {
    super('scope_missing', { required_scope: scope });
    this.name = 'ScopeError';
  }
}

/**
 * A person working in built-in app `appId`: its manifest's `uses` as read
 * scopes and its `writes` as write scopes (`manifestScopes`). A core call
 * outside what the app declares is a ScopeError, so a screen cannot quietly
 * reach records its app never said it touches.
 */
export function coreContextForSession(
  session: Session,
  db: SupabaseClient,
  appId: string,
  options: { ip?: string | null } = {},
): CoreContext {
  const app = appById(appId);
  if (!app) throw new Error(`coreContextForSession: no built-in app '${appId}'`);
  return {
    firmId: session.firmId,
    db,
    scopes: new Set(manifestScopes(app)),
    actor: { kind: 'person', personId: session.user.notionUserId, name: session.user.name, role: session.user.role },
    ip: options.ip ?? null,
  };
}

/** An app calling /api/v1: its service account, and its key's scopes within the firm's grant. */
export function coreContextForApi(ctx: ApiContext): CoreContext {
  return {
    firmId: ctx.firmId,
    db: ctx.db,
    scopes: new Set(ctx.scopes.filter(isScope)),
    actor: {
      kind: 'app',
      principalId: ctx.principal.id,
      installationId: ctx.app.installationId,
      appId: ctx.app.id,
      appName: ctx.app.name,
      tokenId: ctx.key.id,
    },
    ip: ctx.ip,
  };
}

/** Throws ScopeError unless the caller holds `scope` (`files:content` covers `files:read`). */
export function requireScope(ctx: CoreContext, scope: Scope): void {
  if (!scopeCovers([...ctx.scopes], scope)) throw new ScopeError(scope);
}
