import type { FeatureKey } from '@/lib/firm/feature-shape';
import { consentDocument, consentState, type InstallationGrant } from './consent';
import { appsOnFeature } from './install-unit';

/*
 * The two answers `resolveFeature` needs from the apps layer, pure: is an app
 * on this key blocked on the instance, and do the firm's installs still cover
 * what the key's apps send out.
 */

export type FeatureConsent = 'ok' | 'needs_reconsent';

/** A key is blocked when any app on it is: the key is one switch. */
export function featureBlocked(key: FeatureKey, blockedApps: ReadonlyMap<string, unknown>): boolean {
  return appsOnFeature(key).some((app) => blockedApps.has(app.id));
}

/**
 * `ok` when every app on the key has a live installation whose grant covers
 * every install-gated disclosure in its current form. An app with no
 * installation at all counts as not consented: a switch that is on with
 * nobody's consent behind it is the drift apply_app_change exists to prevent,
 * so it fails closed.
 */
export function featureConsent(key: FeatureKey, installations: ReadonlyMap<string, InstallationGrant>): FeatureConsent {
  const unit = appsOnFeature(key);
  const disclosures = consentDocument(unit).disclosures;
  for (const app of unit) {
    const installation = installations.get(app.id);
    if (!installation || consentState(disclosures, installation) !== 'ok') return 'needs_reconsent';
  }
  return 'ok';
}
