import { APPS } from './registry';
import type { AppManifest } from './manifest';
import { resolveAppStates } from './state';

/*
 * Every app in one firm's Lumilex (docs/rfcs/0001-implementation-spec.md, G3):
 * the registry's built-ins, then the apps from outside the firm has
 * installed, each as its approved manifest describes it. The Apps page lists
 * these; phase 2b's panels read the same list. A firm's own internal apps are
 * listed on the Developer API's page, not here.
 */
export async function appsForFirm(firmId: string): Promise<AppManifest[]> {
  const states = await resolveAppStates(firmId);
  const connected = [...states.values()]
    .filter((f) => f.connected && f.installations.length > 0)
    .map((f) => f.app)
    .sort((a, b) => a.name.localeCompare(b.name));
  return [...APPS, ...connected];
}
