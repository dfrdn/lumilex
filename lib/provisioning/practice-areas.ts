import { PRACTICE_AREA_KEYS, type FeatureKey } from '@/lib/firm/feature-shape';
import { appsOnFeature } from '@/lib/apps/install-unit';

/**
 * Which practice areas a provisioning run installs, decided from the firm's
 * history rather than from which rows this run wrote: an area the firm is
 * entitled to, whose switch is off, and none of whose apps has ever had an
 * installation or a consent row. That finishes a run that stopped between
 * registering the rows and installing the last area, and it leaves alone an
 * area a partner removed (its removed installation and uninstall consent
 * stay). `touched` is the app ids with any such row.
 */
export function practiceAreasToInstall(
  entitled: Readonly<Record<string, boolean | undefined>>,
  enabled: ReadonlyMap<string, boolean>,
  touched: ReadonlySet<string>,
): { install: FeatureKey[]; leftOff: FeatureKey[] } {
  const candidates = PRACTICE_AREA_KEYS.filter((key) => entitled[key] === true && enabled.get(key) !== true);
  const install = candidates.filter((key) => appsOnFeature(key).every((app) => !touched.has(app.id)));
  return { install, leftOff: candidates.filter((key) => !install.includes(key)) };
}

/** The app ids whose history {@link practiceAreasToInstall} needs, for the areas it might install. */
export function practiceAreaAppIds(
  entitled: Readonly<Record<string, boolean | undefined>>,
  enabled: ReadonlyMap<string, boolean>,
): string[] {
  return PRACTICE_AREA_KEYS.filter((key) => entitled[key] === true && enabled.get(key) !== true).flatMap((key) =>
    appsOnFeature(key).map((app) => app.id),
  );
}
