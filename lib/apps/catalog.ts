import { z } from 'zod';
import { CONNECTED_APP_ID, RESERVED_ID_PREFIXES, appIdMatchesHost, manifestHost, reverseHost } from './connected-manifest';
import { RULE_SET_FORMAT } from '@/lib/content/schema/rule-set';

/*
 * A catalog (docs/rfcs/0001-implementation-spec.md, J3): a signed JSON list of
 * apps from outside the firm and content packs, with who publishes each, which
 * manifest digests were reviewed, and which versions must not run. Pure and
 * client-safe; the signature, sequence and expiry are checked in
 * catalog-verify.ts, and public/schemas/catalog.v1.json is generated from this
 * schema by `npm run content:check -- --write`.
 *
 * What a JSON schema cannot hold is checked here too, and any of it refuses
 * the whole catalog — its maintainers' CI holds the same rules, so a catalog
 * that breaks one was not built by it:
 *
 *   - every listing names a publisher the catalog lists;
 *   - an app's id begins with its publisher's verified domain, reversed, so a
 *     listing cannot claim another publisher's name;
 *   - a connected app's id is its manifest host reversed and then one name,
 *     the rule its manifest is held to when it is installed (G3), for every
 *     version it lists;
 *   - ids are unique, and none is one this repository keeps for itself.
 */

export const CATALOG_FORMAT = 'lumilex.catalog/1' as const;
/** The largest catalog an instance will read. */
export const MAX_CATALOG_BYTES = 2 * 1024 * 1024;
/** The largest signature file. */
export const MAX_SIGNATURE_BYTES = 4 * 1024;
/** The largest content pack. */
export const MAX_CONTENT_PACK_BYTES = 512 * 1024;
/** A catalog may name an expiry at most this far ahead, so a frozen one stops being trusted. */
export const MAX_CATALOG_LIFETIME_DAYS = 14;

const KEBAB = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const HOSTNAME = /^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)(\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;
const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
const SHA256_HEX = /^[0-9a-f]{64}$/;
const TAG = /<\/?[a-z!?][^>]*>?/i;

const text = (max: number) => z.string().trim().min(1).max(max).refine((s) => !TAG.test(s), 'plain text, without HTML tags');
const httpsUrl = z.string().max(2000).regex(/^https:\/\/[^\s<>"]+$/, 'an https:// address');
const instant = z.string().datetime({ offset: true });
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'a date written YYYY-MM-DD');
const sha256 = z.string().regex(SHA256_HEX, '64 lowercase hex characters');

export const catalogPublisherSchema = z.object({
  id: z.string().max(40).regex(KEBAB, 'kebab-case'),
  name: text(80),
  /** Proved by the catalog's maintainers (a well-known file or a DNS record). Absent: not verified. */
  verified_domain: z.string().max(253).regex(HOSTNAME, 'a host name').optional(),
  security_contact: z.string().max(200).optional(),
  github: z.string().regex(/^[A-Za-z0-9-]{1,39}$/, 'a GitHub username').optional(),
}).strict();

/** What a review covered: one manifest digest, by whom, on which checklist, until when. */
export const catalogReviewSchema = z.object({
  by: text(80),
  on: day,
  expires: day,
  review: z.string().max(60).regex(/^[a-z0-9.-]+$/, 'a checklist name such as security-review-v1'),
  manifest_sha256: sha256,
}).strict();

/** For a content pack, what was reviewed is the pack's own digest. */
export const catalogContentReviewSchema = catalogReviewSchema.omit({ manifest_sha256: true }).extend({
  content_sha256: sha256,
}).strict();

const categories = z.array(z.string().max(40).regex(KEBAB, 'kebab-case')).max(5);

export const catalogConnectedEntrySchema = z.object({
  id: z.string().max(120).regex(CONNECTED_APP_ID, 'reversed host, then a name'),
  kind: z.literal('connected'),
  publisher: z.string().max(40),
  name: text(60),
  summary: text(300),
  categories,
  /** Where a firm is sent to start installing it: the app's own page, which then sends the person to authorize. */
  install_url: httpsUrl,
  versions: z.array(z.object({
    version: z.string().max(40).regex(SEMVER, 'a semantic version'),
    manifest_url: httpsUrl,
    sha256,
  }).strict()).min(1).max(20),
  verified: catalogReviewSchema.optional(),
}).strict();

export const catalogContentEntrySchema = z.object({
  id: z.string().max(120).regex(CONNECTED_APP_ID, 'reversed domain, then a name'),
  kind: z.literal('content'),
  publisher: z.string().max(40),
  name: text(60),
  summary: text(300),
  categories,
  content: z.object({
    format: z.literal(RULE_SET_FORMAT),
    url: httpsUrl,
    sha256,
  }).strict(),
  verified: catalogContentReviewSchema.optional(),
}).strict();

export const catalogRevocationSchema = z.object({
  app: z.string().max(120).regex(CONNECTED_APP_ID),
  /** The versions that must not run; '*' for every version. */
  versions: z.array(z.union([z.literal('*'), z.string().max(40).regex(SEMVER)])).min(1).max(50),
  reason: text(300),
  on: day,
}).strict();

const catalogShape = z.object({
  $schema: z.string().max(200).optional(),
  format: z.literal(CATALOG_FORMAT),
  issued_at: instant,
  expires_at: instant,
  sequence: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  publishers: z.array(catalogPublisherSchema).max(500),
  apps: z.array(z.discriminatedUnion('kind', [catalogConnectedEntrySchema, catalogContentEntrySchema])).max(2000),
  revoked: z.array(catalogRevocationSchema).max(2000),
}).strict();

export const catalogSchema = catalogShape.superRefine((c, ctx) => {
  for (const p of catalogProblems(c)) ctx.addIssue({ code: 'custom', path: p.path, message: p.message });
});

export type Catalog = z.infer<typeof catalogShape>;
export type CatalogPublisher = z.infer<typeof catalogPublisherSchema>;
export type CatalogConnectedEntry = z.infer<typeof catalogConnectedEntrySchema>;
export type CatalogContentEntry = z.infer<typeof catalogContentEntrySchema>;
export type CatalogEntry = CatalogConnectedEntry | CatalogContentEntry;
export type CatalogReview = z.infer<typeof catalogReviewSchema>;
export type CatalogContentReview = z.infer<typeof catalogContentReviewSchema>;
export type CatalogRevocation = z.infer<typeof catalogRevocationSchema>;

export interface CatalogProblem {
  path: (string | number)[];
  message: string;
}

/** The rules across listings, publishers and hosts. */
export function catalogProblems(c: Catalog): CatalogProblem[] {
  const problems: CatalogProblem[] = [];
  const publishers = new Map<string, CatalogPublisher>();
  c.publishers.forEach((p, i) => {
    if (publishers.has(p.id)) problems.push({ path: ['publishers', i, 'id'], message: `publisher ${p.id} is listed twice` });
    publishers.set(p.id, p);
  });
  const ids = new Set<string>();
  c.apps.forEach((a, i) => {
    if (ids.has(a.id)) problems.push({ path: ['apps', i, 'id'], message: `${a.id} is listed twice` });
    ids.add(a.id);
    if (RESERVED_ID_PREFIXES.some((r) => a.id.startsWith(r))) {
      problems.push({ path: ['apps', i, 'id'], message: `${a.id} uses an id this repository keeps for itself` });
    }
    const publisher = publishers.get(a.publisher);
    if (!publisher) {
      problems.push({ path: ['apps', i, 'publisher'], message: `${a.publisher} is not a publisher this catalog lists` });
    } else if (publisher.verified_domain && !a.id.startsWith(`${reverseHost(publisher.verified_domain)}.`)) {
      problems.push({
        path: ['apps', i, 'id'],
        message: `${a.id} must begin with ${reverseHost(publisher.verified_domain)}., its publisher's verified domain reversed`,
      });
    }
    if (a.kind === 'connected') {
      a.versions.forEach((v, j) => {
        const host = manifestHost(v.manifest_url);
        if (!host || !appIdMatchesHost(a.id, host)) {
          problems.push({ path: ['apps', i, 'versions', j, 'manifest_url'], message: `${a.id} is not served from ${host ?? 'that address'} reversed` });
        }
      });
      const installHost = manifestHost(a.install_url);
      const manifestHosts = a.versions.map((v) => manifestHost(v.manifest_url)).filter((h): h is string => !!h);
      if (!installHost || !manifestHosts.some((h) => installHost === h || installHost.endsWith(`.${h}`) || h.endsWith(`.${installHost}`))) {
        problems.push({ path: ['apps', i, 'install_url'], message: 'the install address must be on the app’s own host' });
      }
      const seen = new Set<string>();
      a.versions.forEach((v, j) => {
        if (seen.has(v.version)) problems.push({ path: ['apps', i, 'versions', j, 'version'], message: `version ${v.version} is listed twice` });
        seen.add(v.version);
      });
    }
  });
  return problems;
}

export type CatalogParse =
  | { ok: true; catalog: Catalog }
  | { ok: false; problems: CatalogProblem[] };

export function parseCatalog(raw: unknown): CatalogParse {
  const parsed = catalogSchema.safeParse(raw);
  if (parsed.success) return { ok: true, catalog: parsed.data };
  return {
    ok: false,
    problems: parsed.error.issues.slice(0, 50).map((i) => ({ path: i.path.map((p) => (typeof p === 'symbol' ? String(p) : p)), message: i.message })),
  };
}

/** Whether `version` is among the revoked ones ('*' revokes every version). */
export function isVersionRevoked(version: string | null | undefined, revoked: readonly string[]): boolean {
  if (revoked.includes('*')) return true;
  return !!version && revoked.includes(version);
}

/**
 * Whether a listing can no longer be installed because of what the trusted
 * catalogs revoke: a connected app when every version it lists is revoked, a
 * content pack (which has no version) only when '*' is. The catalog page and
 * the install route both ask this, so the button and the server agree.
 */
export function isListingRevoked(entry: CatalogEntry, revoked: readonly string[]): boolean {
  if (entry.kind === 'connected') return entry.versions.every((v) => isVersionRevoked(v.version, revoked));
  return isVersionRevoked(null, revoked);
}

/**
 * Who owns the rule sets a content pack brings, as `rule_sets.publisher`
 * records it. A publisher id is unique only inside one catalog, and an
 * instance may trust several, so the id alone would let one catalog's "acme"
 * replace another's sets. The proved domain names the same owner in every
 * catalog; without one, the owner is the publisher in that catalog only.
 */
export function contentPackOwner(listing: { catalogId: string; entry: Pick<CatalogEntry, 'publisher'>; publisher: Pick<CatalogPublisher, 'verified_domain'> | null }): string {
  return listing.publisher?.verified_domain ?? `${listing.catalogId}:${listing.entry.publisher}`;
}

/** The catalog's revocations, merged per app. */
export function revocationsByApp(c: Pick<Catalog, 'revoked'>): Map<string, { versions: string[]; reason: string }> {
  const out = new Map<string, { versions: string[]; reason: string }>();
  for (const r of c.revoked) {
    const prior = out.get(r.app);
    const versions = [...new Set([...(prior?.versions ?? []), ...r.versions])].sort();
    out.set(r.app, { versions, reason: prior?.reason || r.reason });
  }
  return out;
}

/** The version of a connected listing a manifest address names, or null. */
export function catalogVersionFor(entry: CatalogConnectedEntry, manifestUrl: string): CatalogConnectedEntry['versions'][number] | null {
  return entry.versions.find((v) => v.manifest_url === manifestUrl) ?? null;
}

/**
 * Where a person is sent to install a connected app from the catalog: the
 * app's own install page, told which Lumilex to come back to. The app reads
 * that instance's /.well-known/lumilex.json and starts authorization there.
 */
export function catalogInstallRedirect(entry: CatalogConnectedEntry, instanceBaseUrl: string): string {
  const u = new URL(entry.install_url);
  u.searchParams.set('lumilex', new URL(instanceBaseUrl).origin);
  u.hash = '';
  return u.toString();
}
