import { getServiceDbForFirm } from '@/lib/tenancy/service-db';
import { manilaToday } from '@/lib/dates';
import { verifiedMark } from './catalog-verify';
import { loadCatalogListings, matchConnectedListing, type CatalogListing } from './catalog-store';
import type { CatalogConnectedEntry, CatalogReview } from './catalog';

/*
 * Where a connected app's approved manifest came from
 * (docs/rfcs/0001-implementation-spec.md, J3). An installation names the
 * catalog that listed its manifest address at exactly the digest a partner
 * approved, and keeps a snapshot of the review when the review covered that
 * digest. Worked out again from the pinned digest on every install, approval
 * and re-consent, so it is the same whichever way the app was installed.
 */

/** What the Verified mark says, as it stood when the manifest was approved. */
export interface VerifiedSnapshot extends CatalogReview {
  publisher: string;
  domain: string;
  catalog: string;
}

export interface CatalogProvenance {
  catalogId: string;
  catalogName: string;
  publisherName: string;
  verified: VerifiedSnapshot | null;
}

/** Pure: the provenance of a manifest fetched at `sha256` from `manifestUrl`, against these listings. */
export function provenanceFor(
  listings: readonly CatalogListing[],
  appId: string,
  manifestUrl: string,
  sha256: string,
  today: string,
): CatalogProvenance | null {
  const listed = matchConnectedListing(listings, appId, manifestUrl);
  if (!listed || listed.version.sha256 !== sha256) return null;
  const { listing } = listed;
  const entry: CatalogConnectedEntry = listing.entry;
  const mark = verifiedMark({ entry, publisher: listing.publisher, fetchedSha: sha256, today });
  return {
    catalogId: listing.catalogId,
    catalogName: listing.catalogName,
    publisherName: listing.publisher?.name ?? entry.publisher,
    verified: mark && entry.verified
      ? { ...entry.verified, publisher: listing.publisher!.name, domain: listing.publisher!.verified_domain!, catalog: listing.catalogName }
      : null,
  };
}

export async function catalogProvenance(appId: string, manifestUrl: string, sha256: string): Promise<CatalogProvenance | null> {
  return provenanceFor(await loadCatalogListings(), appId, manifestUrl, sha256, manilaToday());
}

/**
 * Write the provenance onto the installation. On install and approval it is
 * set outright; on re-consent the catalog stays what it was when the catalog
 * no longer lists the new digest, and only the mark is taken away.
 *
 * It runs after the change committed and is display only, so a failure to
 * read the catalogs or to write the row is logged and never fails the change.
 */
export async function recordCatalogProvenance(
  firmId: string,
  installationId: string,
  manifest: { appId: string; manifestUrl: string; sha256: string },
  mode: 'install' | 'reconsent',
): Promise<void> {
  try {
    const found = await catalogProvenance(manifest.appId, manifest.manifestUrl, manifest.sha256);
    const patch: Record<string, unknown> = { verified: found?.verified ?? null };
    if (found || mode === 'install') patch.catalog_id = found?.catalogId ?? null;
    const { error } = await getServiceDbForFirm(firmId).from('app_installations').update(patch).eq('id', installationId);
    if (error) console.error('[catalog] provenance write failed:', error.message);
  } catch (err) {
    console.error('[catalog] provenance failed:', err instanceof Error ? err.message : err);
  }
}
