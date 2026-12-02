import { resolveAppStates, connectedRule, type AppFacts } from './state';
import { connectedAppManifest, connectedConsentDocument, type ConnectedManifest } from './connected-manifest';
import { consentHash } from './consent-hash';
import { loadBlockedApps } from './instance-policy';

/*
 * A connected app's facts before it is installed: what the install rule and
 * apply_app_change need, from a manifest just fetched. Its id is the
 * manifest's own, which the manifest's host vouches for. An app the firm has
 * installed is decided on what it has; one only asked for is decided on the
 * manifest as it is now, with the request kept so an install supersedes it.
 */
export async function newConnectedFacts(
  firmId: string,
  loaded: { manifest: ConnectedManifest; host: string; sha256: string; url: string },
): Promise<AppFacts> {
  const [states, blocked] = await Promise.all([resolveAppStates(firmId), loadBlockedApps()]);
  const existing = states.get(loaded.manifest.id);
  if (existing?.connected && existing.installations.length > 0) return existing;
  const hub = states.get('connected-apps');
  const document = connectedConsentDocument(loaded.manifest, loaded.host);
  const app = connectedAppManifest(loaded.manifest);
  const block = blocked.get(app.id) ?? blocked.get('connected-apps') ?? null;
  return {
    app,
    unit: [app],
    feature: null,
    internal: null,
    connected: { manifest: loaded.manifest, approved: null, manifestUrl: loaded.url, sha256: loaded.sha256, host: loaded.host },
    document,
    consentHash: consentHash(document),
    firm: hub?.firm ?? { activePartners: 0 },
    rule: connectedRule(app.id, {
      entitled: hub?.rule.entitled ?? false,
      blocked: block !== null,
      hubReady: hub?.status === 'active' && !!hub.rule.entitled && !hub.rule.blocked,
    }),
    status: 'none',
    installations: [],
    pendingRequest: existing?.pendingRequest ?? null,
    blockReason: block?.reason ?? null,
  };
}
