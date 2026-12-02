import { createHash, createPrivateKey, generateKeyPairSync, randomBytes, randomUUID, sign, type KeyObject } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';

/*
 * The notifier as a connected app: what an app outside the firm does to be
 * installed and to call the API (docs/developers/oauth.md), with node:crypto
 * and fetch and nothing else.
 *
 *   publishedManifest   manifest.json, moved onto the host the service is
 *                       reached at (its id is that host reversed), with this
 *                       service's own public key;
 *   startAuthorization  the address a partner is sent to, with PKCE S256 and a
 *                       state kept here until the answer comes back;
 *   finishAuthorization the answer checked (state, issuer), and the code
 *                       exchanged with the verifier and a signed assertion;
 *   TokenStore          the access token, refreshed before it expires; each
 *                       refresh token is used once and replaced.
 *
 * The private key never leaves this service. Nothing here logs a token.
 */

export interface PublicJwk {
  kty: 'OKP';
  crv: 'Ed25519';
  x: string;
  kid: string;
  use: 'sig';
  alg: 'EdDSA';
}

export interface SigningKey {
  kid: string;
  privateKey: KeyObject;
  publicJwk: PublicJwk;
}

/** A new Ed25519 key pair, as the PEM to keep and the JWK to publish. */
export function generateSigningKey(kid: string): { pem: string; key: SigningKey } {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const x = (publicKey.export({ format: 'jwk' }) as { x: string }).x;
  return {
    pem: privateKey.export({ format: 'pem', type: 'pkcs8' }).toString(),
    key: { kid, privateKey, publicJwk: { kty: 'OKP', crv: 'Ed25519', x, kid, use: 'sig', alg: 'EdDSA' } },
  };
}

/** The key file setup wrote: `{ kid, pem }`. */
export function loadSigningKey(path: string): SigningKey {
  const { kid, pem } = JSON.parse(readFileSync(path, 'utf8')) as { kid: string; pem: string };
  const privateKey = createPrivateKey(pem);
  const x = (privateKey.export({ format: 'jwk' }) as { x: string }).x;
  return { kid, privateKey, publicJwk: { kty: 'OKP', crv: 'Ed25519', x, kid, use: 'sig', alg: 'EdDSA' } };
}

export function saveSigningKey(path: string, kid: string, pem: string): void {
  writeFileSync(path, JSON.stringify({ kid, pem }), { mode: 0o600 });
}

/** `notifier.example.com` → `com.example.notifier`. */
export function reverseHost(host: string): string {
  return host.split('.').reverse().join('.');
}

const NAME = 'hearing-notifier';

/** The manifest this service serves at `<origin>/lumilex.json`, from manifest.json, on its own host and key. */
export function publishedManifest(base: Record<string, unknown>, origin: string, jwk: PublicJwk): Record<string, unknown> {
  const host = new URL(origin).hostname;
  const at = (path: string) => `https://${host}${path}`;
  const publisher = base.publisher as Record<string, unknown>;
  return {
    ...base,
    id: `${reverseHost(host)}.${NAME}`,
    publisher: { ...publisher, url: at('') },
    homepage: at(''),
    privacyPolicy: at('/privacy'),
    support: at('/support'),
    redirectUris: [at('/oauth/callback')],
    jwks: { keys: [jwk] },
    webhookHosts: [host],
  };
}

export interface Discovery {
  issuer: string;
  authorize_url: string;
  token_url: string;
  revocation_url: string;
  api_base: string;
}

/** The instance's OAuth addresses, from /.well-known/lumilex.json. */
export async function discover(lumilexUrl: string): Promise<Discovery> {
  const res = await fetch(new URL('/.well-known/lumilex.json', lumilexUrl), { signal: AbortSignal.timeout(4_000) });
  if (!res.ok) throw new Error(`discovery answered ${res.status}`);
  return (await res.json()) as Discovery;
}

const b64url = (b: Buffer) => b.toString('base64url');

export function pkcePair(): { verifier: string; challenge: string } {
  const verifier = b64url(randomBytes(32));
  return { verifier, challenge: b64url(createHash('sha256').update(verifier, 'ascii').digest()) };
}

export interface PendingAuthorization {
  state: string;
  verifier: string;
  createdAt: number;
}

/** Where to send a partner (grant `install`) or a person connecting it for themselves (`user`). */
export function startAuthorization(input: {
  discovery: Discovery;
  manifestUrl: string;
  clientId: string;
  redirectUri: string;
  scopes: readonly string[];
  grant: 'install' | 'user';
}): { url: string; pending: PendingAuthorization } {
  const { verifier, challenge } = pkcePair();
  const state = b64url(randomBytes(24));
  const url = new URL(input.discovery.authorize_url);
  for (const [k, v] of Object.entries({
    response_type: 'code', client_id: input.clientId, manifest_url: input.manifestUrl, redirect_uri: input.redirectUri,
    scope: input.scopes.join(' '), state, code_challenge: challenge, code_challenge_method: 'S256', grant: input.grant,
  })) url.searchParams.set(k, v);
  return { url: url.href, pending: { state, verifier, createdAt: Date.now() } };
}

/** A `private_key_jwt` assertion for the token or revocation endpoint: five minutes, used once. */
export function clientAssertion(clientId: string, audience: string, key: SigningKey): string {
  const now = Math.floor(Date.now() / 1000);
  const part = (v: unknown) => b64url(Buffer.from(JSON.stringify(v)));
  const head = part({ alg: 'EdDSA', typ: 'JWT', kid: key.kid });
  const body = part({ iss: clientId, sub: clientId, aud: audience, iat: now, exp: now + 300, jti: randomUUID() });
  return `${head}.${body}.${b64url(sign(null, Buffer.from(`${head}.${body}`, 'ascii'), key.privateKey))}`;
}

export interface TokenSet {
  access_token: string;
  refresh_token: string;
  expires_in: number;
  scope: string;
  installation: { id: string; api_base: string };
}

export class OAuthError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string) {
    super(`token endpoint answered ${status} ${code}`);
    this.status = status;
    this.code = code;
  }
}

async function tokenRequest(discovery: Discovery, clientId: string, key: SigningKey, form: Record<string, string>): Promise<TokenSet> {
  const res = await fetch(discovery.token_url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      ...form,
      client_id: clientId,
      client_assertion_type: 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer',
      client_assertion: clientAssertion(clientId, discovery.token_url, key),
    }).toString(),
    signal: AbortSignal.timeout(4_000),
  });
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) throw new OAuthError(res.status, typeof body.error === 'string' ? body.error : 'unknown');
  return body as unknown as TokenSet;
}

export type CallbackCheck = { ok: true; code: string } | { ok: false; reason: 'no_such_state' | 'expired' | 'wrong_issuer' | 'denied' | 'no_code' };

/** Ten minutes, as long as a code lives. */
const PENDING_FOR_MS = 10 * 60 * 1000;

/** The redirect's query, checked against the request this service started (RFC 9207 for `iss`). */
export function checkCallback(query: URLSearchParams, pending: PendingAuthorization | undefined, issuer: string): CallbackCheck {
  if (!pending || query.get('state') !== pending.state) return { ok: false, reason: 'no_such_state' };
  if (Date.now() - pending.createdAt > PENDING_FOR_MS) return { ok: false, reason: 'expired' };
  if (query.get('iss') !== issuer) return { ok: false, reason: 'wrong_issuer' };
  if (query.get('error')) return { ok: false, reason: 'denied' };
  const code = query.get('code');
  return code ? { ok: true, code } : { ok: false, reason: 'no_code' };
}

export function exchangeCode(input: {
  discovery: Discovery;
  clientId: string;
  key: SigningKey;
  code: string;
  verifier: string;
  redirectUri: string;
}): Promise<TokenSet> {
  return tokenRequest(input.discovery, input.clientId, input.key, {
    grant_type: 'authorization_code', code: input.code, code_verifier: input.verifier, redirect_uri: input.redirectUri,
  });
}

/**
 * The access token the API client uses. A minute before it expires, the
 * refresh token is spent for a new pair: the old refresh token is dead from
 * then on, so the new one replaces it before anything else happens, and is
 * written to `path` when one is given. Two calls at once share one refresh.
 */
export class TokenStore {
  private tokens: TokenSet | null = null;
  private expiresAt = 0;
  private refreshing: Promise<void> | null = null;
  private readonly discovery: Discovery;
  private readonly clientId: string;
  private readonly key: SigningKey;
  private readonly path: string | undefined;

  constructor(discovery: Discovery, clientId: string, key: SigningKey, path?: string) {
    this.discovery = discovery;
    this.clientId = clientId;
    this.key = key;
    this.path = path;
    if (path) {
      try {
        const saved = JSON.parse(readFileSync(path, 'utf8')) as { tokens: TokenSet; expiresAt: number };
        this.tokens = saved.tokens;
        this.expiresAt = saved.expiresAt;
      } catch {
        // Not connected yet.
      }
    }
  }

  get connected(): boolean {
    return this.tokens !== null;
  }

  set(tokens: TokenSet): void {
    this.tokens = tokens;
    this.expiresAt = Date.now() + tokens.expires_in * 1000;
    if (this.path) writeFileSync(this.path, JSON.stringify({ tokens, expiresAt: this.expiresAt }), { mode: 0o600 });
  }

  async accessToken(): Promise<string> {
    if (!this.tokens) throw new Error('not connected: a partner installs the app from /connect first');
    if (Date.now() > this.expiresAt - 60_000) await this.refresh();
    return this.tokens.access_token;
  }

  refresh(): Promise<void> {
    this.refreshing ??= (async () => {
      try {
        if (!this.tokens) throw new Error('not connected');
        this.set(await tokenRequest(this.discovery, this.clientId, this.key, {
          grant_type: 'refresh_token', refresh_token: this.tokens.refresh_token,
        }));
      } finally {
        this.refreshing = null;
      }
    })();
    return this.refreshing;
  }
}
