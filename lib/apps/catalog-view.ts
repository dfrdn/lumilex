import type { CatalogEntry } from './catalog';
import { isListingRevoked, isVersionRevoked } from './catalog';
import { verifiedMark } from './catalog-verify';
import type { CatalogListing } from './catalog-store';
import type { VerifiedSnapshot } from './catalog-provenance';
import type { AppRevocation } from './instance-policy';

/*
 * The catalog as one firm sees it (docs/rfcs/0001-implementation-spec.md, J3):
 * the trusted catalogs' current listings, less what the firm already has and
 * what the operator blocked, each with its review and whether this firm can
 * start an install. Pure; the page, the detail page and GET /api/apps/catalog
 * build it from the same reads.
 */

export interface CatalogVersionView {
  version: string;
  manifestUrl: string;
  revoked: boolean;
}

export interface CatalogItem {
  id: string;
  kind: 'connected' | 'content';
  name: string;
  summary: string;
  categories: string[];
  catalogId: string;
  catalogName: string;
  publisher: { id: string; name: string; domain: string | null; securityContact: string | null };
  /** The review, when it covers what an install would be pinned to. */
  verified: (VerifiedSnapshot & { version: string | null }) | null;
  versions: CatalogVersionView[];
  /** Why it cannot be installed here, or null. */
  unavailable: 'connected_apps_off' | 'revoked' | null;
  revokedReason: string | null;
}

export interface CatalogFirmView {
  items: CatalogItem[];
  /** Listed apps this firm already has, by id. */
  installed: CatalogItem[];
}

function reviewOf(listing: CatalogListing, today: string): CatalogItem['verified'] {
  const { entry, publisher } = listing;
  if (!entry.verified || !publisher?.verified_domain) return null;
  let sha: string;
  let version: string | null = null;
  if (entry.kind === 'connected') {
    const reviewed = entry.versions.find((v) => v.sha256 === entry.verified!.manifest_sha256);
    if (!reviewed) return null;
    sha = reviewed.sha256;
    version = reviewed.version;
  } else {
    sha = entry.content.sha256;
  }
  if (!verifiedMark({ entry, publisher, fetchedSha: sha, today })) return null;
  const v = entry.verified;
  return {
    by: v.by, on: v.on, expires: v.expires, review: v.review, manifest_sha256: sha,
    publisher: publisher.name, domain: publisher.verified_domain, catalog: listing.catalogName, version,
  };
}

export function catalogItem(
  listing: CatalogListing,
  ctx: { today: string; connectedAvailable: boolean; revocation: AppRevocation | null },
): CatalogItem {
  const entry: CatalogEntry = listing.entry;
  const revoked = ctx.revocation?.versions ?? [];
  const versions = entry.kind === 'connected'
    ? entry.versions.map((v) => ({ version: v.version, manifestUrl: v.manifest_url, revoked: isVersionRevoked(v.version, revoked) }))
    : [];
  const allRevoked = isListingRevoked(entry, revoked);
  return {
    id: entry.id,
    kind: entry.kind,
    name: entry.name,
    summary: entry.summary,
    categories: entry.categories,
    catalogId: listing.catalogId,
    catalogName: listing.catalogName,
    publisher: {
      id: entry.publisher,
      name: listing.publisher?.name ?? entry.publisher,
      domain: listing.publisher?.verified_domain ?? null,
      securityContact: listing.publisher?.security_contact ?? null,
    },
    verified: reviewOf(listing, ctx.today),
    versions,
    unavailable: allRevoked ? 'revoked' : entry.kind === 'connected' && !ctx.connectedAvailable ? 'connected_apps_off' : null,
    revokedReason: ctx.revocation?.reason || null,
  };
}

/** Every listing a firm may see: blocked ones dropped, installed ones set apart. */
export function catalogFirmView(
  listings: readonly CatalogListing[],
  ctx: {
    today: string;
    connectedAvailable: boolean;
    blocked: ReadonlySet<string>;
    installedIds: ReadonlySet<string>;
    revocations: ReadonlyMap<string, AppRevocation>;
  },
): CatalogFirmView {
  const items: CatalogItem[] = [];
  const installed: CatalogItem[] = [];
  for (const listing of listings) {
    if (ctx.blocked.has(listing.entry.id)) continue;
    if (listing.entry.kind === 'connected' && ctx.blocked.has('connected-apps')) continue;
    const item = catalogItem(listing, {
      today: ctx.today, connectedAvailable: ctx.connectedAvailable, revocation: ctx.revocations.get(listing.entry.id) ?? null,
    });
    (ctx.installedIds.has(item.id) ? installed : items).push(item);
  }
  const byName = (a: CatalogItem, b: CatalogItem) => a.name.localeCompare(b.name);
  return { items: items.sort(byName), installed: installed.sort(byName) };
}

/** Whether this person can begin installing an item here, and what the button says. The routes decide again. */
export function catalogStart(
  item: Pick<CatalogItem, 'kind' | 'unavailable'>,
  person: { role: string; activePartners: number },
): { canStart: boolean; label: string; note: string | null } {
  if (item.unavailable === 'revoked') return { canStart: false, label: '', note: 'Every version it lists has been revoked.' };
  if (item.unavailable === 'connected_apps_off') {
    return { canStart: false, label: '', note: 'Your firm doesn’t have Connected apps. A partner installs it from Apps first.' };
  }
  const solo = person.activePartners === 0;
  const installs = person.role === 'partner' || (person.role === 'lawyer' && solo);
  if (item.kind === 'content') {
    return installs
      ? { canStart: true, label: 'Review what it adds', note: null }
      : { canStart: false, label: '', note: solo ? 'A lawyer adds content packs for the firm.' : 'A partner adds content packs for the firm.' };
  }
  if (installs) return { canStart: true, label: 'Install', note: 'You go to its maker’s site, then back here to approve what it asks for.' };
  if (person.role === 'admin' || person.role === 'super_user') {
    return { canStart: true, label: 'Ask a partner to approve', note: 'You go to its maker’s site, then back here to send the request.' };
  }
  return { canStart: false, label: '', note: 'A partner installs apps for the firm.' };
}
