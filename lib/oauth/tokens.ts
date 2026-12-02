import { randomUUID } from 'node:crypto';
import { getServiceDbForFirm } from '@/lib/tenancy/service-db';
import { absoluteAppUrl, appBaseUrl } from '@/lib/app-url';
import { mintToken } from '@/lib/api/tokens';

/*
 * The OAuth tokens a connected app holds (docs/rfcs/0001-implementation-spec.md,
 * G2), all rows of `api_tokens`, stored as their sha256 like every key:
 *
 *   auth_code  10 minutes, used once, carrying its PKCE challenge and the
 *              redirect it was sent to;
 *   access     an hour, the bearer /api/v1 takes;
 *   refresh    30 days, used once: each use issues a new pair.
 *
 * A code and every token it led to share a `family_id`. A code or a refresh
 * token presented a second time means someone else has a copy, and the whole
 * family is revoked (RFC 6819 §5.2.2.3, RFC 9700 §4.14). Spending and
 * revoking a family both take its lock, so the two never interleave.
 */

export const AUTH_CODE_SECONDS = 10 * 60;
export const ACCESS_TOKEN_SECONDS = 60 * 60;
export const REFRESH_TOKEN_SECONDS = 30 * 24 * 60 * 60;

/** The issuer the authorize redirect names (RFC 9207) and the token endpoint answers as. */
export function oauthIssuer(): string {
  return new URL(appBaseUrl()).origin;
}

/** The audience a client assertion names: this exact address. */
export function tokenEndpointUrl(): string {
  return absoluteAppUrl('/api/oauth/token');
}

export function authorizeUrl(): string {
  return absoluteAppUrl('/oauth/authorize');
}

export function revokeEndpointUrl(): string {
  return absoluteAppUrl('/api/oauth/revoke');
}

const at = (seconds: number) => new Date(Date.now() + seconds * 1000).toISOString();

export async function mintAuthCode(input: {
  firmId: string;
  installationId: string;
  principalId: string;
  scopes: readonly string[];
  codeChallenge: string;
  redirectUri: string;
  createdBy: string;
}): Promise<string> {
  const minted = mintToken('auth_code');
  const { error } = await getServiceDbForFirm(input.firmId).from('api_tokens').insert({
    firm_id: input.firmId,
    installation_id: input.installationId,
    principal_id: input.principalId,
    kind: 'auth_code',
    token_hash: minted.hash,
    token_prefix: minted.prefix,
    scopes: [...input.scopes],
    family_id: randomUUID(),
    meta: { code_challenge: input.codeChallenge, redirect_uri: input.redirectUri },
    created_by: input.createdBy,
    expires_at: at(AUTH_CODE_SECONDS),
  });
  if (error) throw new Error(`auth code insert failed: ${error.message}`);
  return minted.raw;
}

export interface IssuedPair {
  access: string;
  refresh: string;
  accessExpiresIn: number;
}

export type Exchange = { spent: true; pair: IssuedPair } | { spent: false; revoked: number };

/**
 * Spend a code or a refresh token and issue a new access and refresh token in
 * its family, as one transaction under the family's lock
 * (exchange_oauth_token). Only the caller that got there first spends it; any
 * other finds it spent and revokes the family, the winner's new pair included,
 * whichever order the two arrive in.
 */
export async function exchangeToken(input: {
  firmId: string;
  tokenId: string;
  scopes: readonly string[];
  createdBy: string;
}): Promise<Exchange> {
  const access = mintToken('access');
  const refresh = mintToken('refresh');
  const row = (kind: 'access' | 'refresh', t: ReturnType<typeof mintToken>, seconds: number) => ({
    kind, token_hash: t.hash, token_prefix: t.prefix, scopes: [...input.scopes], created_by: input.createdBy, expires_at: at(seconds),
  });
  const { data, error } = await getServiceDbForFirm(input.firmId).rpc('exchange_oauth_token', {
    p_firm_id: input.firmId,
    p_token_id: input.tokenId,
    p_tokens: [row('access', access, ACCESS_TOKEN_SECONDS), row('refresh', refresh, REFRESH_TOKEN_SECONDS)],
  });
  if (error) throw new Error(`exchange_oauth_token failed: ${error.message}`);
  const r = data as { spent: boolean; revoked: number };
  if (!r.spent) return { spent: false, revoked: r.revoked };
  return { spent: true, pair: { access: access.raw, refresh: refresh.raw, accessExpiresIn: ACCESS_TOKEN_SECONDS } };
}

/** Revoke every token of a family that is still live, under the family's lock. */
export async function revokeFamily(firmId: string, familyId: string, reason: string): Promise<number> {
  const { data, error } = await getServiceDbForFirm(firmId).rpc('revoke_oauth_family', {
    p_firm_id: firmId, p_family_id: familyId, p_reason: reason,
  });
  if (error) throw new Error(`token family revoke failed: ${error.message}`);
  return Number(data ?? 0);
}

/** Revoke one token. */
export async function revokeTokenById(firmId: string, tokenId: string, by: string, reason: string): Promise<void> {
  const { error } = await getServiceDbForFirm(firmId)
    .from('api_tokens')
    .update({ revoked_at: new Date().toISOString(), revoked_by: by, revoked_reason: reason })
    .eq('id', tokenId)
    .is('revoked_at', null);
  if (error) throw new Error(`token revoke failed: ${error.message}`);
}

/** Revoke every live token a principal holds (a person revoked their own grant). */
export async function revokePrincipalTokens(firmId: string, principalId: string, by: string, reason: string): Promise<void> {
  const { error } = await getServiceDbForFirm(firmId)
    .from('api_tokens')
    .update({ revoked_at: new Date().toISOString(), revoked_by: by, revoked_reason: reason })
    .eq('principal_id', principalId)
    .is('revoked_at', null);
  if (error) throw new Error(`token revoke failed: ${error.message}`);
}
