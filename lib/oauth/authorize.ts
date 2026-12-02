import type { ConnectedManifest } from '@/lib/apps/connected-manifest';
import { manifestScopeList } from '@/lib/apps/connected-manifest';
import { isScope, type Scope } from '@/lib/apps/scopes';
import { isValidChallenge } from './pkce';

/*
 * The authorization request, checked (docs/rfcs/0001-implementation-spec.md,
 * G3). Pure: the authorize page and its POST both parse the query through
 * here, and the tests hold the refusals.
 *
 * Every refusal here is shown on Lumilex's own page and never sent back to the
 * app's redirect URI: until the redirect is known to be one the app's manifest
 * lists exactly, redirecting would make the authorize URL an open redirect
 * (and a mismatch is exactly when it isn't known). S256 PKCE is required,
 * `response_type` is `code` and nothing else, and the scopes asked for are at
 * most the manifest's — for a person's own grant, at most what the firm
 * granted.
 */

export type AuthorizeGrant = 'install' | 'user';

export interface AuthorizeParams {
  clientId: string;
  manifestUrl: string;
  redirectUri: string;
  /** Null: everything the manifest (or, for a person's own grant, the firm's grant) allows. */
  scopes: Scope[] | null;
  state: string;
  codeChallenge: string;
  grant: AuthorizeGrant;
}

export type AuthorizeError =
  | 'invalid_request'
  | 'unsupported_response_type'
  | 'pkce_s256_required'
  | 'invalid_scope'
  | 'redirect_uri_mismatch'
  | 'client_mismatch'
  | 'manifest_invalid'
  | 'manifest_unreachable'
  | 'feature_unavailable'
  | 'blocked'
  | 'manifest_url_installs_disabled'
  | 'manifest_mismatch'
  | 'app_revoked'
  | 'not_installed'
  | 'delegate_not_offered'
  | 'service_not_offered'
  | 'grant_not_for_role'
  | 'demo';

export const AUTHORIZE_ERROR_TEXT: Record<AuthorizeError, string> = {
  invalid_request: 'The app sent an incomplete or malformed request. Nothing was shared.',
  unsupported_response_type: 'The app asked for something other than an authorization code. Nothing was shared.',
  pkce_s256_required: 'The app did not protect this request with PKCE (S256), so it was refused. Nothing was shared.',
  invalid_scope: 'The app asked for more than it says it needs. Nothing was shared.',
  redirect_uri_mismatch: 'The app asked to send you to an address its manifest does not list exactly. Nothing was shared, and you were not sent there.',
  client_mismatch: 'The app’s name in the request does not match its manifest. Nothing was shared.',
  manifest_invalid: 'The app’s manifest is not valid, so it cannot be installed. Nothing was shared.',
  manifest_unreachable: 'The app’s manifest could not be read from its address. Nothing was shared.',
  feature_unavailable: 'Connected apps aren’t available to your firm. Ask whoever runs your Lumilex.',
  blocked: 'Whoever runs your Lumilex has blocked this app.',
  manifest_url_installs_disabled: 'Whoever runs your Lumilex installs apps only from the catalogs it trusts, and no trusted catalog lists this one. Nothing was shared.',
  manifest_mismatch: 'The app’s manifest is not the one the catalog lists for it: it changed after it was listed. Nothing was shared.',
  app_revoked: 'A catalog your Lumilex trusts has revoked this version of the app. Nothing was shared.',
  not_installed: 'Your firm hasn’t installed this app. A partner installs it first; then you can connect it for yourself.',
  delegate_not_offered: 'This app acts as its own account, not as you, so there is nothing to connect for yourself.',
  service_not_offered: 'This app acts only as each person who connects it. Connect it for yourself instead.',
  grant_not_for_role: 'Your role can’t connect apps for yourself: you would have no page to see or end the connection on.',
  demo: 'Connecting outside apps isn’t available in the demo.',
};

const ID = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/;
const STATE = /^[\x21-\x7e]{1,512}$/;

type Raw = Record<string, string | string[] | undefined>;

function one(raw: Raw, key: string): string | null {
  const v = raw[key];
  if (Array.isArray(v)) return v.length === 1 ? v[0] : null;
  return typeof v === 'string' ? v : null;
}

export type ParamsCheck = { ok: true; params: AuthorizeParams } | { ok: false; error: AuthorizeError };

/** Parse the authorize query. A repeated parameter is malformed (RFC 6749 §3.1). */
export function parseAuthorizeParams(raw: Raw): ParamsCheck {
  const keys = ['client_id', 'manifest_url', 'redirect_uri', 'response_type', 'scope', 'state', 'code_challenge', 'code_challenge_method', 'grant'];
  if (keys.some((k) => Array.isArray(raw[k]) && (raw[k] as string[]).length !== 1)) return { ok: false, error: 'invalid_request' };
  const clientId = one(raw, 'client_id');
  const manifestUrl = one(raw, 'manifest_url');
  const redirectUri = one(raw, 'redirect_uri');
  const state = one(raw, 'state');
  if (!clientId || !ID.test(clientId) || clientId.length > 120) return { ok: false, error: 'invalid_request' };
  if (!manifestUrl || !/^https:\/\//.test(manifestUrl) || manifestUrl.length > 2000) return { ok: false, error: 'invalid_request' };
  if (!redirectUri || redirectUri.length > 2000) return { ok: false, error: 'invalid_request' };
  if (!state || !STATE.test(state)) return { ok: false, error: 'invalid_request' };
  if (one(raw, 'response_type') !== 'code') return { ok: false, error: 'unsupported_response_type' };
  const method = one(raw, 'code_challenge_method');
  const challenge = one(raw, 'code_challenge');
  if (method !== 'S256' || !challenge || !isValidChallenge(challenge)) return { ok: false, error: 'pkce_s256_required' };
  const grantRaw = one(raw, 'grant') ?? 'install';
  if (grantRaw !== 'install' && grantRaw !== 'user') return { ok: false, error: 'invalid_request' };

  const scopeRaw = one(raw, 'scope');
  let scopes: Scope[] | null = null;
  if (scopeRaw !== null && scopeRaw.trim() !== '') {
    const words = scopeRaw.trim().split(/\s+/);
    if (words.length > 30 || words.some((w) => !isScope(w))) return { ok: false, error: 'invalid_scope' };
    scopes = [...new Set(words as Scope[])].sort();
  }

  return {
    ok: true,
    params: { clientId, manifestUrl, redirectUri, scopes, state, codeChallenge: challenge, grant: grantRaw },
  };
}

export type ManifestFit = { ok: true; scopes: Scope[] } | { ok: false; error: AuthorizeError };

/**
 * Hold the request to the manifest: the same app, a redirect it lists exactly
 * (byte for byte: no trailing slash added, no case folded), a grant it offers,
 * and scopes within what it declares — and, for a person's own grant, within
 * what the firm granted the installation.
 */
export function fitToManifest(
  params: AuthorizeParams,
  manifest: ConnectedManifest,
  opts: { grantedScopes?: readonly string[] } = {},
): ManifestFit {
  if (params.clientId !== manifest.id) return { ok: false, error: 'client_mismatch' };
  if (!manifest.redirectUris.includes(params.redirectUri)) return { ok: false, error: 'redirect_uri_mismatch' };
  if (params.grant === 'user' && manifest.principal === 'service') return { ok: false, error: 'delegate_not_offered' };

  const declared = manifestScopeList(manifest);
  const ceiling = params.grant === 'user' && opts.grantedScopes
    ? declared.filter((s) => opts.grantedScopes!.includes(s))
    : declared;
  const asked = params.scopes ?? ceiling;
  if (asked.length === 0 || asked.some((s) => !ceiling.includes(s))) return { ok: false, error: 'invalid_scope' };
  return { ok: true, scopes: [...asked].sort() };
}

/**
 * Who may let an already-installed app take a code for the firm's own
 * account: whoever may install it (a partner, or a lawyer in a firm with no
 * active partner). An identity decision, so super_user may not.
 */
export function mayMintServiceCode(role: string, activePartners: number): boolean {
  return role === 'partner' || (role === 'lawyer' && activePartners === 0);
}

/** The redirect back to the app with its code (RFC 6749 §4.1.2), naming the issuer (RFC 9207). */
export function codeRedirect(redirectUri: string, params: { code: string; state: string; iss: string }): string {
  const u = new URL(redirectUri);
  u.searchParams.set('code', params.code);
  u.searchParams.set('state', params.state);
  u.searchParams.set('iss', params.iss);
  return u.toString();
}

/** The redirect back to the app when the person said no (RFC 6749 §4.1.2.1). Only once the redirect is known good. */
export function deniedRedirect(redirectUri: string, params: { state: string; iss: string }): string {
  const u = new URL(redirectUri);
  u.searchParams.set('error', 'access_denied');
  u.searchParams.set('state', params.state);
  u.searchParams.set('iss', params.iss);
  return u.toString();
}

/** The query that re-opens the same authorize page (after a stale consent, or for a restart). */
export function authorizeQuery(params: AuthorizeParams): string {
  const q = new URLSearchParams({
    response_type: 'code',
    client_id: params.clientId,
    manifest_url: params.manifestUrl,
    redirect_uri: params.redirectUri,
    state: params.state,
    code_challenge: params.codeChallenge,
    code_challenge_method: 'S256',
    grant: params.grant,
  });
  if (params.scopes) q.set('scope', params.scopes.join(' '));
  return q.toString();
}
