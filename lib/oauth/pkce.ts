import { createHash, timingSafeEqual } from 'node:crypto';

/*
 * PKCE (RFC 7636), S256 only (docs/rfcs/0001-implementation-spec.md, G3). A
 * code is useless without the verifier the app kept, so a code read off a
 * redirect by anyone else exchanges for nothing. `plain` is refused: it would
 * make the challenge the verifier.
 */

/** 43 to 128 characters of the unreserved set, as the RFC requires of a verifier and of an S256 challenge. */
const VERIFIER = /^[A-Za-z0-9\-._~]{43,128}$/;
const CHALLENGE = /^[A-Za-z0-9_-]{43}$/;

export function isValidVerifier(verifier: string): boolean {
  return typeof verifier === 'string' && VERIFIER.test(verifier);
}

export function isValidChallenge(challenge: string): boolean {
  return typeof challenge === 'string' && CHALLENGE.test(challenge);
}

/** BASE64URL(SHA256(ASCII(verifier))), without padding. */
export function s256Challenge(verifier: string): string {
  return createHash('sha256').update(verifier, 'ascii').digest('base64url');
}

/** Whether `verifier` is the one `challenge` was made from. Constant-time over the challenge. */
export function verifierMatches(verifier: string, challenge: string): boolean {
  if (!isValidVerifier(verifier) || !isValidChallenge(challenge)) return false;
  const a = Buffer.from(s256Challenge(verifier), 'ascii');
  const b = Buffer.from(challenge, 'ascii');
  return a.length === b.length && timingSafeEqual(a, b);
}
