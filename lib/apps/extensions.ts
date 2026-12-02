import { cache } from 'react';
import { getServiceDbForFirm } from '@/lib/tenancy/service-db';
import { resolveFeature } from '@/lib/firm/features';
import { connectedManifestSchema, type ConnectedManifest } from './connected-manifest';
import { loadBlockedApps } from './instance-policy';
import { extensionsAt, type PanelLocation, type RecordExtension } from './panels';

/*
 * The panels and actions the firm's installed outside apps put on one kind of
 * record (docs/rfcs/0001-implementation-spec.md, H3). Read on the firm-scoped
 * service client: installations are deny-by-default, and what reaches the
 * page is the approved manifest's placement list, never a record. Whether the
 * viewer may open the record is decided when a context is asked for, through
 * their own client.
 */

export interface InstalledExtension extends RecordExtension {
  installationId: string;
  appId: string;
  appName: string;
  /** The manifest host, as the frame's chrome names it. */
  host: string;
}

export interface LiveConnectedInstallation {
  id: string;
  appId: string;
  manifest: ConnectedManifest;
  manifestUrl: string | null;
  grantedScopes: string[];
  panelHosts: string[];
}

/** Every active outside app's approved manifest and grant, unless Connected apps is off for the firm. */
export const loadConnectedInstallations = cache(async (firmId: string): Promise<LiveConnectedInstallation[]> => {
  const [feature, blocked] = await Promise.all([resolveFeature(firmId, 'connected_apps'), loadBlockedApps()]);
  if (!feature.available) return [];
  const { data, error } = await getServiceDbForFirm(firmId)
    .from('app_installations')
    .select('id, app_id, manifest, manifest_url, granted_scopes, panel_hosts')
    .eq('kind', 'connected')
    .eq('status', 'active')
    .limit(200);
  if (error) throw new Error(`app_installations read failed: ${error.message}`);
  return ((data ?? []) as Record<string, unknown>[]).flatMap((r) => {
    if (blocked.has(r.app_id as string)) return [];
    const parsed = connectedManifestSchema.safeParse(r.manifest);
    if (!parsed.success || parsed.data.id !== r.app_id) return [];
    return [{
      id: r.id as string,
      appId: r.app_id as string,
      manifest: parsed.data,
      manifestUrl: (r.manifest_url as string | null) ?? null,
      grantedScopes: (r.granted_scopes as string[]) ?? [],
      panelHosts: (r.panel_hosts as string[]) ?? [],
    }];
  });
});

function hostOf(url: string | null): string {
  try {
    return url ? new URL(url).hostname : '';
  } catch {
    return '';
  }
}

/** What each installed app shows at this location, in app-name order. */
export async function extensionsForLocation(firmId: string, location: PanelLocation): Promise<InstalledExtension[]> {
  const installs = await loadConnectedInstallations(firmId);
  return installs
    .map((i) => ({
      installationId: i.id,
      appId: i.appId,
      appName: i.manifest.name,
      host: hostOf(i.manifestUrl),
      ...extensionsAt(i.manifest, location, i),
    }))
    .filter((e) => e.panels.length + e.actions.length > 0)
    .sort((a, b) => a.appName.localeCompare(b.appName));
}
