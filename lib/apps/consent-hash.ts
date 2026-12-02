import { createHash } from 'node:crypto';
import { canonicalConsentJson, type ConsentDocument } from './consent';

/** `sha256:<hex>` over the canonical JSON of a consent document. Server only. */
export function consentHash(doc: ConsentDocument): string {
  return `sha256:${createHash('sha256').update(canonicalConsentJson(doc)).digest('hex')}`;
}
