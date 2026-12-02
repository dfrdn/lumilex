import { canonicalConsentJson, type ConsentDocument } from './consent';

/**
 * The same `sha256:<hex>` as consent-hash.ts, in the browser: a form that
 * builds its own consent document (an internal app's) posts back the hash of
 * exactly what it showed, and the server rebuilds the document from the
 * posted fields and compares. consent-hash-browser.test.ts holds the two equal.
 */
export async function browserConsentHash(doc: ConsentDocument): Promise<string> {
  const bytes = new TextEncoder().encode(canonicalConsentJson(doc));
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return `sha256:${[...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
}
