import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/*
 * Standard Webhooks signing (standardwebhooks.com), the scheme every delivery
 * carries (docs/rfcs/0001-implementation-spec.md, E3). No IO: tested on the
 * published vector in vectors.json, which docs/developers/webhooks.md points
 * receivers at.
 *
 *   webhook-id         msg_<delivery id>, the same on every retry: dedupe on it
 *   webhook-timestamp  seconds since the epoch
 *   webhook-signature  space-separated `v1,<base64 HMAC-SHA256>`, one per
 *                      secret that is live, so a receiver mid-rotation accepts
 *                      either
 *
 * The signed content is `${id}.${timestamp}.${body}`; the key is the secret's
 * base64 after `whsec_`.
 */

export const SECRET_PREFIX = 'whsec_';
export const DEFAULT_TOLERANCE_SECONDS = 300;

/** A new endpoint secret: `whsec_` and 32 random bytes in base64. */
export function newWebhookSecret(): string {
  return `${SECRET_PREFIX}${randomBytes(32).toString('base64')}`;
}

function key(secret: string): Buffer {
  const raw = secret.startsWith(SECRET_PREFIX) ? secret.slice(SECRET_PREFIX.length) : secret;
  const bytes = Buffer.from(raw, 'base64');
  if (bytes.length === 0) throw new Error('webhook secret is empty');
  return bytes;
}

function signOne(secret: string, msgId: string, timestamp: number, body: string): string {
  return createHmac('sha256', key(secret)).update(`${msgId}.${timestamp}.${body}`).digest('base64');
}

/** The `webhook-signature` header: one `v1,` entry per live secret. */
export function signWebhook(secrets: string[], msgId: string, timestamp: number, body: string): string {
  if (secrets.length === 0) throw new Error('no secret to sign with');
  return secrets.map((s) => `v1,${signOne(s, msgId, timestamp, body)}`).join(' ');
}

export type VerifyResult = { ok: true } | { ok: false; reason: 'missing_headers' | 'bad_timestamp' | 'stale' | 'mismatch' };

/**
 * What a receiver does: check the timestamp is within `tolerance` of now and
 * that one of the signatures was made with one of `secrets`. Constant-time.
 */
export function verifyWebhook(
  headers: { id: string | null; timestamp: string | null; signature: string | null },
  body: string,
  secrets: string[],
  nowSeconds: number = Math.floor(Date.now() / 1000),
  tolerance: number = DEFAULT_TOLERANCE_SECONDS,
): VerifyResult {
  if (!headers.id || !headers.timestamp || !headers.signature) return { ok: false, reason: 'missing_headers' };
  if (!/^\d{1,12}$/.test(headers.timestamp)) return { ok: false, reason: 'bad_timestamp' };
  const ts = Number(headers.timestamp);
  if (Math.abs(nowSeconds - ts) > tolerance) return { ok: false, reason: 'stale' };

  const offered = headers.signature
    .split(' ')
    .map((part) => part.split(','))
    .filter(([version, sig]) => version === 'v1' && !!sig)
    .map(([, sig]) => Buffer.from(sig, 'base64'));
  for (const secret of secrets) {
    const expected = Buffer.from(signOne(secret, headers.id, ts, body), 'base64');
    if (offered.some((o) => o.length === expected.length && timingSafeEqual(o, expected))) return { ok: true };
  }
  return { ok: false, reason: 'mismatch' };
}
