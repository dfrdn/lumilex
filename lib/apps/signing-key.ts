import { createHash, createPrivateKey, createPublicKey, type KeyObject } from 'node:crypto';
import type { Ed25519Jwk, Jwks } from './connected-manifest';

/*
 * The instance's own signing key (docs/rfcs/0001-implementation-spec.md, H2):
 * an Ed25519 private key, PKCS#8 DER in base64, in APP_SIGNING_KEY, with the
 * key it replaced in APP_SIGNING_KEY_PREVIOUS while contexts signed by it can
 * still be in flight. It signs the contexts panels and actions receive;
 * GET /.well-known/lumilex/jwks.json publishes the public halves, so an app
 * can check a context came from here and can never make one.
 *
 * Per instance, like INTEGRATION_CREDS_KEY. Optional at boot: without it
 * Connected apps reports `platform_unconfigured` rather than install an app
 * whose panels could not work. Generate one with
 *
 *   node -e "const {generateKeyPairSync}=require('crypto');console.log(generateKeyPairSync('ed25519').privateKey.export({type:'pkcs8',format:'der'}).toString('base64'))"
 */

export interface InstanceSigningKey {
  kid: string;
  privateKey: KeyObject;
  publicJwk: Ed25519Jwk;
}

export class SigningKeyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SigningKeyError';
  }
}

/** RFC 7638 thumbprint, shortened: the same key always has the same kid. */
function thumbprint(x: string): string {
  return createHash('sha256').update(JSON.stringify({ crv: 'Ed25519', kty: 'OKP', x })).digest('base64url').slice(0, 16);
}

/** Parse one key. Throws SigningKeyError on anything but an Ed25519 PKCS#8 key. */
export function parseSigningKey(raw: string): InstanceSigningKey {
  let privateKey: KeyObject;
  try {
    privateKey = createPrivateKey({ key: Buffer.from(raw.trim(), 'base64'), format: 'der', type: 'pkcs8' });
  } catch {
    throw new SigningKeyError('The signing key is not a base64 PKCS#8 private key.');
  }
  if (privateKey.asymmetricKeyType !== 'ed25519') throw new SigningKeyError('The signing key must be Ed25519.');
  const jwk = createPublicKey(privateKey).export({ format: 'jwk' }) as { x?: string };
  if (!jwk.x) throw new SigningKeyError('The signing key has no public half.');
  const kid = thumbprint(jwk.x);
  return { kid, privateKey, publicJwk: { kty: 'OKP', crv: 'Ed25519', x: jwk.x, kid, use: 'sig', alg: 'EdDSA' } };
}

let memo: { raw: string; previous: string; keys: { current: InstanceSigningKey; previous: InstanceSigningKey | null } } | null = null;

/** Whether APP_SIGNING_KEY holds a usable key; the previous key never decides it. Never throws. */
export function isAppSigningConfigured(): boolean {
  try {
    instanceSigningKeys();
    return true;
  } catch {
    return false;
  }
}

/** The current key and, during a rotation, the previous one. Throws when APP_SIGNING_KEY is unset or unusable. */
export function instanceSigningKeys(): { current: InstanceSigningKey; previous: InstanceSigningKey | null } {
  const raw = process.env.APP_SIGNING_KEY?.trim() ?? '';
  const previous = process.env.APP_SIGNING_KEY_PREVIOUS?.trim() ?? '';
  if (!raw) throw new SigningKeyError('APP_SIGNING_KEY is not set.');
  if (memo && memo.raw === raw && memo.previous === previous) return memo.keys;
  const keys = { current: parseSigningKey(raw), previous: previous ? parsePreviousKey(previous) : null };
  memo = { raw, previous, keys };
  return keys;
}

/**
 * The previous key is only there to verify contexts still in flight, so a
 * mistake in it costs those contexts and nothing else: it is logged and
 * treated as absent. Throwing would turn Connected apps off for every firm
 * while the current key is fine.
 */
function parsePreviousKey(raw: string): InstanceSigningKey | null {
  try {
    return parseSigningKey(raw);
  } catch (err) {
    console.error(`APP_SIGNING_KEY_PREVIOUS is ignored: ${(err as Error).message}`);
    return null;
  }
}

/** The public keys an app checks a context against. Empty when the instance has none. */
export function instanceJwks(): Jwks {
  if (!isAppSigningConfigured()) return { keys: [] };
  const { current, previous } = instanceSigningKeys();
  return { keys: previous && previous.kid !== current.kid ? [current.publicJwk, previous.publicJwk] : [current.publicJwk] };
}
