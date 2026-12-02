import { AUTHORIZE_ERROR_TEXT } from '@/lib/oauth/authorize';
import { isVersionRevoked } from './catalog';
import { loadCatalogListings, matchConnectedListing } from './catalog-store';
import { loadRevocations, manifestUrlInstallsAllowed } from './instance-policy';
import type { AppChange } from './install-rule';
import type { AppFacts } from './state';

/*
 * What the trusted catalogs say about a connected app's change that a person
 * decides after the authorize page did (docs/rfcs/0001-implementation-spec.md,
 * J3): approving an admin's request, and re-consenting to a manifest the
 * daily refresh picked up. The authorize page refuses a revoked version, an
 * unlisted app while installs by address are off, and a listed app whose
 * manifest is not the listed one; a request filed before any of those became
 * true, or a manifest that changed since, is held to the same rules here.
 */

export type CatalogRefusal = 'app_revoked' | 'manifest_url_installs_disabled' | 'manifest_mismatch';

export const CATALOG_CHANGE_TEXT: Record<CatalogRefusal, string> = {
  app_revoked: AUTHORIZE_ERROR_TEXT.app_revoked,
  manifest_url_installs_disabled: AUTHORIZE_ERROR_TEXT.manifest_url_installs_disabled,
  manifest_mismatch: AUTHORIZE_ERROR_TEXT.manifest_mismatch,
};

export async function catalogChangeRefusal(facts: AppFacts, change: AppChange): Promise<CatalogRefusal | null> {
  const c = facts.connected;
  if (!c || (change.kind !== 'approve' && change.kind !== 'reconsent')) return null;
  const revoked = (await loadRevocations()).get(facts.app.id);
  if (revoked && isVersionRevoked(c.manifest.version, revoked.versions)) return 'app_revoked';
  if (change.kind !== 'approve') return null;
  const listed = matchConnectedListing(await loadCatalogListings(), facts.app.id, c.manifestUrl);
  if (!listed) return (await manifestUrlInstallsAllowed()) ? null : 'manifest_url_installs_disabled';
  return listed.version.sha256 === c.sha256 ? null : 'manifest_mismatch';
}
