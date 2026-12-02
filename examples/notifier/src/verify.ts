import { createHmac, timingSafeEqual } from 'node:crypto';

/*
 * Checking that a delivery came from Lumilex, the Standard Webhooks way
 * (standardwebhooks.com). Any Standard Webhooks library does the same; this
 * one is written out so it can be read.
 *
 *   1. The key is the secret after `whsec_`, base64-decoded.
 *   2. Sign `${webhook-id}.${webhook-timestamp}.${raw body}` with HMAC-SHA256.
 *   3. `webhook-signature` lists `v1,<base64>` entries, one per live secret;
 *      accept if any equals yours, compared in constant time.
 *   4. Refuse a timestamp more than five minutes from this clock: a captured
 *      delivery cannot be replayed later.
 */

export const TOLERANCE_SECONDS = 300;

export interface DeliveryHeaders {
  id: string | null;
  timestamp: string | null;
  signature: string | null;
}

export type Verdict = { ok: true } | { ok: false; reason: 'missing_headers' | 'bad_timestamp' | 'stale' | 'mismatch' };

function hmacKey(secret: string): Buffer {
  const raw = secret.startsWith('whsec_') ? secret.slice('whsec_'.length) : secret;
  return Buffer.from(raw, 'base64');
}

export function sign(secret: string, id: string, timestamp: number, body: string): string {
  return createHmac('sha256', hmacKey(secret)).update(`${id}.${timestamp}.${body}`).digest('base64');
}

export function verifyDelivery(
  headers: DeliveryHeaders,
  body: string,
  secrets: readonly string[],
  nowSeconds: number = Math.floor(Date.now() / 1000),
): Verdict {
  if (!headers.id || !headers.timestamp || !headers.signature) return { ok: false, reason: 'missing_headers' };
  if (!/^\d{1,12}$/.test(headers.timestamp)) return { ok: false, reason: 'bad_timestamp' };
  const timestamp = Number(headers.timestamp);
  if (Math.abs(nowSeconds - timestamp) > TOLERANCE_SECONDS) return { ok: false, reason: 'stale' };

  const offered = headers.signature
    .split(' ')
    .map((entry) => entry.split(','))
    .filter(([version, value]) => version === 'v1' && !!value)
    .map(([, value]) => Buffer.from(value, 'base64'));
  for (const secret of secrets.filter(Boolean)) {
    const expected = Buffer.from(sign(secret, headers.id, timestamp, body), 'base64');
    if (offered.some((o) => o.length === expected.length && timingSafeEqual(o, expected))) return { ok: true };
  }
  return { ok: false, reason: 'mismatch' };
}

/**
 * The delivery ids already handled. Lumilex retries a delivery under the same
 * `webhook-id` until it gets a 2xx, and may send one twice, so a receiver
 * acts on each id once. Each retry is signed afresh with a new timestamp, so
 * the five-minute check does not catch a duplicate: an id has to be kept for
 * as long as a delivery can be retried (about three days), or persisted.
 * `capacity` bounds memory, not correctness — a busy service keeps them in a
 * store.
 */
export class Deduper {
  private readonly seen = new Map<string, true>();
  private readonly capacity: number;

  constructor(capacity = 10_000) {
    this.capacity = capacity;
  }

  has(id: string): boolean {
    return this.seen.has(id);
  }

  add(id: string): void {
    this.seen.delete(id);
    this.seen.set(id, true);
    while (this.seen.size > this.capacity) {
      const oldest = this.seen.keys().next().value;
      if (oldest === undefined) break;
      this.seen.delete(oldest);
    }
  }
}
