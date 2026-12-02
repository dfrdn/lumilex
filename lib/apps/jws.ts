import { createPublicKey, sign as edSign, verify as edVerify, type KeyObject } from 'node:crypto';
import type { Ed25519Jwk, Jwks } from './connected-manifest';

/*
 * Compact JWS with EdDSA (Ed25519) and nothing else
 * (docs/rfcs/0001-implementation-spec.md, G3). A connected app proves it is
 * itself at the token endpoint with a `private_key_jwt` client assertion
 * signed by a key it published in its manifest, which the installation pinned
 * at consent. Phase 2b signs panel contexts with `signCompactJws`.
 *
 * The algorithm is pinned, not read from the header: `none`, HS256 (the
 * public key used as an HMAC secret) and every other `alg` are refused before
 * any key is touched. The checks are the ones RFC 7523 asks of a client
 * assertion — issuer, subject, audience, expiry — plus an issued-at no more
 * than a minute in the future, a lifetime of at most five minutes, and a jti
 * the caller records so the assertion is used once.
 */

export interface JwsClaims {
  iss?: string;
  sub?: string;
  aud?: string | string[];
  exp?: number;
  iat?: number;
  nbf?: number;
  jti?: string;
  [k: string]: unknown;
}

export type JwsVerification =
  | { ok: true; claims: JwsClaims & { jti: string; exp: number }; kid: string }
  | { ok: false; reason: JwsRefusal };

export type JwsRefusal =
  | 'malformed'
  | 'alg_not_allowed'
  | 'unknown_kid'
  | 'bad_signature'
  | 'wrong_issuer'
  | 'wrong_subject'
  | 'wrong_audience'
  | 'expired'
  | 'not_yet_valid'
  | 'issued_in_future'
  | 'lifetime_too_long'
  | 'jti_missing';

const SEGMENT = /^[A-Za-z0-9_-]+$/;
const MAX_TOKEN_LENGTH = 8 * 1024;
const MAX_SKEW_SECONDS = 60;
const MAX_JTI_LENGTH = 128;

function b64urlDecode(segment: string): Buffer | null {
  if (!SEGMENT.test(segment)) return null;
  return Buffer.from(segment, 'base64url');
}

function b64urlJson(value: unknown): string {
  return Buffer.from(JSON.stringify(value), 'utf8').toString('base64url');
}

function publicKey(jwk: Ed25519Jwk): KeyObject | null {
  try {
    return createPublicKey({ key: { kty: jwk.kty, crv: jwk.crv, x: jwk.x }, format: 'jwk' });
  } catch {
    return null;
  }
}

export interface VerifyOptions {
  /** The audience the token must name: for a client assertion, the absolute token endpoint URL. */
  aud: string;
  iss?: string;
  sub?: string;
  maxAgeSec?: number;
  /** Seconds since the epoch; tests only. */
  now?: number;
}

/** Verify a compact JWS against a key set. Pure apart from the clock. */
export function verifyCompactJws(token: string, jwks: Jwks, opts: VerifyOptions): JwsVerification {
  const refuse = (reason: JwsRefusal): JwsVerification => ({ ok: false, reason });
  if (typeof token !== 'string' || token.length === 0 || token.length > MAX_TOKEN_LENGTH) return refuse('malformed');
  const parts = token.split('.');
  if (parts.length !== 3) return refuse('malformed');
  const [h, p, s] = parts;
  const headerBytes = b64urlDecode(h);
  const payloadBytes = b64urlDecode(p);
  const sig = b64urlDecode(s);
  if (!headerBytes || !payloadBytes || !sig) return refuse('malformed');

  let header: Record<string, unknown>;
  let claims: JwsClaims;
  try {
    header = JSON.parse(headerBytes.toString('utf8'));
    claims = JSON.parse(payloadBytes.toString('utf8'));
  } catch {
    return refuse('malformed');
  }
  if (!header || typeof header !== 'object' || !claims || typeof claims !== 'object' || Array.isArray(claims)) {
    return refuse('malformed');
  }
  if (header.alg !== 'EdDSA') return refuse('alg_not_allowed');
  if ('crit' in header) return refuse('malformed');
  const kid = header.kid;
  if (typeof kid !== 'string') return refuse('unknown_kid');
  const jwk = jwks.keys.find((k) => k.kid === kid);
  if (!jwk) return refuse('unknown_kid');
  const key = publicKey(jwk);
  if (!key) return refuse('unknown_kid');
  if (sig.length !== 64) return refuse('bad_signature');
  if (!edVerify(null, Buffer.from(`${h}.${p}`, 'ascii'), key, sig)) return refuse('bad_signature');

  const now = opts.now ?? Math.floor(Date.now() / 1000);
  const maxAge = opts.maxAgeSec ?? 300;
  if (opts.iss !== undefined && claims.iss !== opts.iss) return refuse('wrong_issuer');
  if (opts.sub !== undefined && claims.sub !== opts.sub) return refuse('wrong_subject');
  const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!audiences.some((a) => a === opts.aud)) return refuse('wrong_audience');
  if (typeof claims.exp !== 'number' || !Number.isFinite(claims.exp)) return refuse('expired');
  if (claims.exp <= now) return refuse('expired');
  if (typeof claims.nbf === 'number' && claims.nbf > now + MAX_SKEW_SECONDS) return refuse('not_yet_valid');
  if (typeof claims.iat === 'number') {
    if (claims.iat > now + MAX_SKEW_SECONDS) return refuse('issued_in_future');
    if (claims.exp - claims.iat > maxAge) return refuse('lifetime_too_long');
  }
  if (claims.exp > now + maxAge + MAX_SKEW_SECONDS) return refuse('lifetime_too_long');
  if (typeof claims.jti !== 'string' || claims.jti.length === 0 || claims.jti.length > MAX_JTI_LENGTH) return refuse('jti_missing');
  return { ok: true, claims: claims as JwsClaims & { jti: string; exp: number }, kid };
}

/** Sign claims as a compact JWS with an Ed25519 private key (a KeyObject or a JWK with `d`). */
export function signCompactJws(claims: JwsClaims, privateKey: KeyObject, kid: string): string {
  const head = b64urlJson({ alg: 'EdDSA', typ: 'JWT', kid });
  const body = b64urlJson(claims);
  const signature = edSign(null, Buffer.from(`${head}.${body}`, 'ascii'), privateKey);
  return `${head}.${body}.${signature.toString('base64url')}`;
}
