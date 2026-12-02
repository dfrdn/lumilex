import type { FeatureKey } from '@/lib/firm/feature-shape';
import type { AppManifest } from './manifest';
import { APPS, appById } from './registry';

/*
 * What one install switches on. Apps that share a feature key are installed and
 * removed together, because the key is the switch: `ai_analysis` drives both
 * Document analysis and Affidavit Review, and a partner installing one is
 * consenting to both. The consent screen names every app in the unit.
 */

/** Every app on a feature key, in registry order. */
export function appsOnFeature(key: FeatureKey): readonly AppManifest[] {
  return APPS.filter((a) => a.feature === key);
}

/**
 * The apps an install of `appId` covers: every app sharing its feature key, or
 * the app alone when it has none. Empty for an id the registry doesn't know.
 */
export function installUnit(appId: string): readonly AppManifest[] {
  const app = appById(appId);
  if (!app) return [];
  return app.feature ? appsOnFeature(app.feature) : [app];
}

/**
 * Whether a firm installs and removes the app itself: a built-in with a
 * feature key, the practice areas among them. System apps are always on, and
 * content gets its switch later (RFC 0001 phase 1).
 */
export function isSwitchable(app: AppManifest): boolean {
  return app.kind === 'builtin' && app.feature !== undefined;
}
