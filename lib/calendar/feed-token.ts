import { createHash, randomBytes } from 'node:crypto';
import { openSecretBag, sealSecretBag } from '@/lib/firm/secrets';

/*
 * The calendar feed credential, as it is stored (20261210_calendar_feed_token_hash.sql).
 * Pure apart from the key the sealing reads from env.
 *
 * The raw token rides in the feed URL and nowhere else. The table keeps its
 * sha256, which the unauthenticated feed route looks a request up by, and a
 * copy sealed under INTEGRATION_CREDS_KEY, which only the person's own
 * Settings page opens to show the link again.
 */

/** A 256-bit URL-safe token. A bearer credential: nothing else gates the feed. */
export function mintFeedToken(): string {
  return randomBytes(32).toString('base64url');
}

/**
 * Hex sha256 of the token's UTF-8 bytes — the same digest the migration
 * computed in SQL (`encode(sha256(convert_to(token, 'UTF8')), 'hex')`) for
 * every token stored before it, which is why existing feed URLs still resolve.
 */
export function hashFeedToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

export function sealFeedToken(token: string, key?: Buffer): string {
  return key ? sealSecretBag({ token }, key) : sealSecretBag({ token });
}

/**
 * The token inside a sealed copy, or null when it cannot be opened — a
 * different INTEGRATION_CREDS_KEY, a tampered blob. The caller offers a new
 * link rather than failing: the old one still works for whoever subscribed,
 * it just cannot be shown.
 */
export function openFeedToken(sealed: string, key?: Buffer): string | null {
  try {
    const token = (key ? openSecretBag(sealed, key) : openSecretBag(sealed)).token;
    return typeof token === 'string' && token.length > 0 ? token : null;
  } catch {
    return null;
  }
}
