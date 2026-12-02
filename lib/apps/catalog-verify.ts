import { createHash, createPublicKey, verify as verifySignature, type KeyObject } from 'node:crypto';
import { z } from 'zod';
import {
  MAX_CATALOG_LIFETIME_DAYS, parseCatalog,
  type Catalog, type CatalogEntry, type CatalogProblem, type CatalogPublisher,
} from './catalog';

/*
 * Whether a fetched catalog may be trusted (docs/rfcs/0001-implementation-spec.md,
 * J3). Pure: the bytes, the signature file and the operator's pinned keys come
 * in, a verdict comes out, and nothing is read or written. The refresh
 * (catalog-refresh.ts) caches only what this accepts.
 *
 * Refused, each for its own reason:
 *
 *   malformed_signature  the .sig file is not { kid, sig } with a 64-byte signature
 *   unknown_kid          signed with a key the operator has not pinned
 *   bad_signature        the signature does not verify over the exact bytes fetched
 *   not_json / invalid   the bytes are not a catalog (checked only after the signature)
 *   rollback             its sequence is not past the last one accepted — unless it
 *                        is that same catalog again, byte for byte (`unchanged`)
 *   expired              its expiry has passed
 *   frozen               its expiry is more than 14 days out: a catalog that never
 *                        has to be re-signed could be replayed long after a revocation
 *   from_the_future      issued more than five minutes from now
 *
 * The signature is checked before anything in the document is believed.
 */

export interface CatalogKey {
  kid: string;
  /** The Ed25519 public key, SubjectPublicKeyInfo DER, base64. */
  ed25519_spki_b64: string;
}

export const catalogKeySchema = z.object({
  kid: z.string().trim().min(1).max(64).regex(/^[A-Za-z0-9._-]+$/, 'letters, digits, dot, dash or underscore'),
  ed25519_spki_b64: z.string().trim().min(40).max(200),
}).strict();

/** An Ed25519 public key from its SPKI base64, or null when it is not one. */
export function parseCatalogKey(spkiB64: string): KeyObject | null {
  try {
    const der = Buffer.from(spkiB64.trim(), 'base64');
    if (der.length === 0) return null;
    const key = createPublicKey({ key: der, format: 'der', type: 'spki' });
    return key.asymmetricKeyType === 'ed25519' ? key : null;
  } catch {
    return null;
  }
}

const signatureFileSchema = z.object({
  kid: z.string().min(1).max(64),
  sig: z.string().min(1).max(200),
}).strict();

export type CatalogRefusal =
  | 'malformed_signature' | 'unknown_kid' | 'bad_signature' | 'not_json' | 'invalid'
  | 'rollback' | 'expired' | 'frozen' | 'from_the_future';

export const CATALOG_REFUSAL_TEXT: Record<CatalogRefusal, string> = {
  malformed_signature: 'The signature file is not { kid, sig } with an Ed25519 signature.',
  unknown_kid: 'It is signed with a key you have not pinned for this catalog.',
  bad_signature: 'The signature does not verify: the catalog was changed after it was signed, or signed with another key.',
  not_json: 'The catalog is not JSON.',
  invalid: 'The catalog does not follow lumilex.catalog/1.',
  rollback: 'Its sequence is not newer than the catalog already accepted: an older catalog is being served.',
  expired: 'It has expired. Its maintainers have not signed a fresh one.',
  frozen: `It names an expiry more than ${MAX_CATALOG_LIFETIME_DAYS} days away, which a catalog may not.`,
  from_the_future: 'It says it was issued in the future.',
};

export type CatalogVerdict =
  | {
      ok: true;
      catalog: Catalog;
      kid: string;
      /** sha256 of the exact bytes, hex. */
      sha256: string;
      /** The same catalog as last accepted: nothing to store. */
      unchanged: boolean;
    }
  | { ok: false; reason: CatalogRefusal; detail: string; problems?: CatalogProblem[] };

const FUTURE_SKEW_MS = 5 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

function refuse(reason: CatalogRefusal, problems?: CatalogProblem[]): CatalogVerdict {
  return { ok: false, reason, detail: CATALOG_REFUSAL_TEXT[reason], ...(problems ? { problems } : {}) };
}

export function verifyCatalog(
  bytes: Uint8Array,
  signatureFile: Uint8Array | string,
  keys: readonly CatalogKey[],
  opts: { lastSequence: number; lastSha256?: string | null; now: Date },
): CatalogVerdict {
  let sigFile: z.infer<typeof signatureFileSchema>;
  try {
    const raw = typeof signatureFile === 'string' ? signatureFile : Buffer.from(signatureFile).toString('utf8');
    const parsed = signatureFileSchema.safeParse(JSON.parse(raw));
    if (!parsed.success) return refuse('malformed_signature');
    sigFile = parsed.data;
  } catch {
    return refuse('malformed_signature');
  }
  const signature = Buffer.from(sigFile.sig, 'base64');
  if (signature.length !== 64) return refuse('malformed_signature');

  const pinned = keys.find((k) => k.kid === sigFile.kid);
  if (!pinned) return refuse('unknown_kid');
  const key = parseCatalogKey(pinned.ed25519_spki_b64);
  if (!key) return refuse('unknown_kid');

  let good = false;
  try {
    good = verifySignature(null, Buffer.from(bytes), key, signature);
  } catch {
    good = false;
  }
  if (!good) return refuse('bad_signature');

  let raw: unknown;
  try {
    raw = JSON.parse(Buffer.from(bytes).toString('utf8'));
  } catch {
    return refuse('not_json');
  }
  const parsed = parseCatalog(raw);
  if (!parsed.ok) return refuse('invalid', parsed.problems);
  const catalog = parsed.catalog;
  const sha256 = createHash('sha256').update(bytes).digest('hex');

  const now = opts.now.getTime();
  const expires = Date.parse(catalog.expires_at);
  const issued = Date.parse(catalog.issued_at);
  if (issued > now + FUTURE_SKEW_MS) return refuse('from_the_future');
  if (expires <= now) return refuse('expired');
  if (expires > now + MAX_CATALOG_LIFETIME_DAYS * DAY_MS) return refuse('frozen');

  const unchanged = catalog.sequence === opts.lastSequence && !!opts.lastSha256 && opts.lastSha256 === sha256;
  if (catalog.sequence <= opts.lastSequence && !unchanged) return refuse('rollback');

  return { ok: true, catalog, kid: sigFile.kid, sha256, unchanged };
}

/**
 * Whether a listing may show Verified for what was actually fetched: a review
 * exists, it covered exactly this digest, it has not expired, and the
 * publisher's domain was proved. Anything else is "Not reviewed".
 */
export function verifiedMark(input: {
  entry: CatalogEntry;
  publisher: CatalogPublisher | null | undefined;
  /** sha256 hex of the manifest (or content pack) as fetched. */
  fetchedSha: string | null | undefined;
  /** YYYY-MM-DD, today. */
  today: string;
}): boolean {
  const { entry, publisher, fetchedSha, today } = input;
  if (!publisher?.verified_domain || !fetchedSha || !entry.verified) return false;
  const reviewed = entry.kind === 'connected'
    ? (entry.verified as { manifest_sha256: string }).manifest_sha256
    : (entry.verified as { content_sha256: string }).content_sha256;
  if (reviewed !== fetchedSha) return false;
  return entry.verified.expires >= today;
}
