import { getSupabase } from '@/lib/supabase';
import { claimsRecordScope } from './record-scope';

/*
 * A token hash to everything withApi and the OAuth token endpoint decide on, in one round trip
 * (resolve_app_token, 20261201_api_tokens.sql). The caller brings no firm: the
 * key is the only thing it has, so the token's own row names the firm, and
 * everything after runs on that firm's scoped client.
 */

export interface ResolvedToken {
  tokenId: string;
  firmId: string;
  kind: string;
  prefix: string;
  scopes: string[];
  expiresAt: string;
  revokedAt: string | null;
  /** When a code or a refresh token was spent. */
  usedAt: string | null;
  familyId: string | null;
  meta: Record<string, unknown>;
  installationId: string;
  installationStatus: string;
  installationKind: string;
  appId: string;
  grantedScopes: string[];
  principal: { id: string; active: boolean; authUserId: string; name: string; kind: 'service' | 'delegate'; role: string | null };
  blocked: boolean;
  /** A connected app's approved `principal`: whom its tokens may act as. Null for the firm's own apps. */
  principalMode: 'service' | 'delegate' | 'both' | null;
  /** The scopes of a manifest waiting for a partner's re-consent, or null when none waits. */
  pendingScopes: string[] | null;
}

/**
 * Whether the installation's approved manifest still offers acting as this
 * kind of account. A panel's token always acts as the person viewing it,
 * whatever the app's own principal: it is read-only and held to one record.
 */
type OfferedInput = Pick<ResolvedToken, 'principalMode' | 'principal' | 'kind'> & { meta: ResolvedToken['meta'] };

export function principalOffered(t: OfferedInput): boolean {
  if (t.principal.kind === 'delegate' && t.kind === 'access' && claimsRecordScope(t.meta)) return true;
  if (t.principalMode === 'service') return t.principal.kind === 'service';
  if (t.principalMode === 'delegate') return t.principal.kind === 'delegate';
  return true;
}

export async function resolveToken(hash: string): Promise<ResolvedToken | null> {
  // firm-resolution lookup: scoped client follows
  const { data, error } = await getSupabase().rpc('resolve_app_token', { p_hash: hash });
  if (error) throw new Error(`resolve_app_token failed: ${error.message}`);
  const r = (Array.isArray(data) ? data[0] : data) as Record<string, unknown> | undefined;
  if (!r) return null;
  return {
    tokenId: r.token_id as string,
    firmId: r.firm_id as string,
    kind: r.kind as string,
    prefix: r.token_prefix as string,
    scopes: (r.scopes as string[]) ?? [],
    expiresAt: r.expires_at as string,
    revokedAt: (r.revoked_at as string | null) ?? null,
    usedAt: (r.used_at as string | null) ?? null,
    familyId: (r.family_id as string | null) ?? null,
    meta: (r.meta as Record<string, unknown> | null) ?? {},
    installationId: r.installation_id as string,
    installationStatus: r.installation_status as string,
    installationKind: r.installation_kind as string,
    appId: r.app_id as string,
    grantedScopes: (r.granted_scopes as string[]) ?? [],
    principal: {
      id: r.principal_id as string,
      active: r.principal_active === true,
      authUserId: r.principal_auth_user_id as string,
      name: r.principal_name as string,
      kind: r.principal_kind as 'service' | 'delegate',
      role: (r.principal_role as string | null) ?? null,
    },
    blocked: r.blocked === true,
    principalMode: (r.principal_mode as ResolvedToken['principalMode']) ?? null,
    pendingScopes: (r.pending_scopes as string[] | null) ?? null,
  };
}
