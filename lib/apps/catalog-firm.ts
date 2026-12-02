import { manilaToday } from '@/lib/dates';
import { resolveFeature } from '@/lib/firm/features';
import { loadCatalogListings, type CatalogListing } from './catalog-store';
import { loadBlockedApps, loadRevocations } from './instance-policy';
import { loadLiveInstallations } from './installations';
import { catalogFirmView, type CatalogFirmView } from './catalog-view';

/*
 * The reads behind one firm's catalog: the instance's current listings, its
 * block list and revocations, whether the firm has Connected apps, and what
 * the firm has installed — the firm's own rows through its scoped client.
 */
export async function loadCatalogFirmView(firmId: string): Promise<CatalogFirmView> {
  const [listings, blocked, revocations, installations, connected] = await Promise.all([
    loadCatalogListings(),
    loadBlockedApps(),
    loadRevocations(),
    loadLiveInstallations(firmId),
    resolveFeature(firmId, 'connected_apps'),
  ]);
  return catalogFirmView(listings, {
    today: manilaToday(),
    connectedAvailable: connected.available,
    blocked: new Set(blocked.keys()),
    installedIds: new Set(installations.keys()),
    revocations,
  });
}

/** One current listing this firm may see (not blocked), or null. */
export async function findCatalogListing(appId: string): Promise<CatalogListing | null> {
  const [listings, blocked] = await Promise.all([loadCatalogListings(), loadBlockedApps()]);
  const listing = listings.find((l) => l.entry.id === appId) ?? null;
  if (!listing || blocked.has(appId) || (listing.entry.kind === 'connected' && blocked.has('connected-apps'))) return null;
  return listing;
}
