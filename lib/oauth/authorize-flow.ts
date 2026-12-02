import type { Session } from '@/lib/session';
import { isDemoFirm } from '@/lib/demo/guard';
import { resolveFeature } from '@/lib/firm/features';
import { loadBlockedApps, loadRevocations, manifestUrlInstallsAllowed } from '@/lib/apps/instance-policy';
import { loadCatalogListings, matchConnectedListing } from '@/lib/apps/catalog-store';
import { isVersionRevoked } from '@/lib/apps/catalog';
import { catalogProvenance, type CatalogProvenance } from '@/lib/apps/catalog-provenance';
import { loadConnectedManifest } from '@/lib/apps/connected';
import { newConnectedFacts } from '@/lib/apps/connected-route';
import { installOrRequest } from '@/lib/apps/internal-route';
import { changeInput, resolveAppStates, type AppFacts } from '@/lib/apps/state';
import { decideAppChange, type AppChange } from '@/lib/apps/install-rule';
import { consentHash } from '@/lib/apps/consent-hash';
import type { ConsentDocument } from '@/lib/apps/consent';
import { delegateConsentDocument, type ConnectedManifest, type ManifestProblem } from '@/lib/apps/connected-manifest';
import type { Scope } from '@/lib/apps/scopes';
import {
  AUTHORIZE_ERROR_TEXT, deniedRedirect, fitToManifest, mayMintServiceCode, parseAuthorizeParams,
  type AuthorizeError, type AuthorizeParams,
} from './authorize';
import { oauthIssuer } from './tokens';
import { canOpen } from '@/lib/nav/access';

/*
 * What the authorize page shows a signed-in person, decided once and shared by
 * the page and its POST (docs/rfcs/0001-implementation-spec.md, G3). The POST
 * calls this again rather than trusting what the page rendered, so a manifest
 * that changed in between, or a person whose role changed, is decided afresh,
 * and the consent hash and manifest digest they read must still match.
 *
 * The firm is the session's, never the request's. The demo refuses before the
 * manifest is fetched, so a visitor cannot make the demo reach any address.
 */

export type AuthorizePlan =
  | { view: 'error'; error: AuthorizeError; message: string; problems: ManifestProblem[] }
  | {
      view: 'install' | 'request';
      params: AuthorizeParams;
      scopes: Scope[];
      facts: AppFacts;
      manifest: ConnectedManifest;
      host: string;
      manifestSha256: string;
      change: AppChange;
      /** The trusted catalog that lists this manifest at this digest, and its review; null for an install by address. */
      catalog: CatalogProvenance | null;
    }
  | {
      view: 'refused';
      params: AuthorizeParams;
      message: string;
      /** Back to the app with access_denied: only ever built once the redirect is known to be the app's own. */
      deny: string;
      appName: string;
    }
  | {
      /** Already installed: a code for the firm's own account, no new consent. */
      view: 'connect';
      params: AuthorizeParams;
      scopes: Scope[];
      facts: AppFacts;
      manifest: ConnectedManifest;
      host: string;
    }
  | {
      /** A person's own grant. */
      view: 'delegate';
      params: AuthorizeParams;
      scopes: Scope[];
      facts: AppFacts;
      manifest: ConnectedManifest;
      host: string;
      document: ConsentDocument;
      consentHash: string;
    };

const error = (e: AuthorizeError, problems: ManifestProblem[] = []): AuthorizePlan => ({
  view: 'error', error: e, message: AUTHORIZE_ERROR_TEXT[e], problems,
});

export async function planAuthorize(session: Session, raw: Record<string, string | string[] | undefined>): Promise<AuthorizePlan> {
  // The demo refuses before anything else, the manifest fetch above all.
  if (await isDemoFirm(session.firmId)) return error('demo');

  const parsed = parseAuthorizeParams(raw);
  if (!parsed.ok) return error(parsed.error);
  const params = parsed.params;

  const firmId = session.firmId;
  const [feature, blocked, states] = await Promise.all([
    resolveFeature(firmId, 'connected_apps'),
    loadBlockedApps(),
    resolveAppStates(firmId),
  ]);
  if (!feature.available) return error(feature.reason === 'blocked_on_instance' ? 'blocked' : 'feature_unavailable');
  if (blocked.has(params.clientId)) return error('blocked');

  const existing = states.get(params.clientId);
  const row = existing?.connected ? existing.installations[0] : undefined;
  const refused = (message: string, appName: string): AuthorizePlan => ({
    view: 'refused', params, message, appName, deny: deniedRedirect(params.redirectUri, { state: params.state, iss: oauthIssuer() }),
  });

  if (existing?.connected && row?.connected) {
    // Installed: decided on what was approved, from where it was approved.
    if (params.manifestUrl !== row.connected.manifestUrl) return error('client_mismatch');
    const approved = existing.connected.approved;
    if (!approved) return error('manifest_invalid');
    const fit = fitToManifest(params, approved, { grantedScopes: row.grantedScopes });
    if (!fit.ok) return error(fit.error);
    const host = existing.connected.host;

    if (params.grant === 'user') {
      // A person ends their own grant on the app's page; a role that cannot
      // open it would hold a grant nothing lets them end.
      if (!canOpen(session.user.role, `/dashboard/apps/${approved.id}`)) return error('grant_not_for_role');
      const document = delegateConsentDocument(approved, host, fit.scopes);
      return { view: 'delegate', params, scopes: fit.scopes, facts: existing, manifest: approved, host, document, consentHash: consentHash(document) };
    }
    if (approved.principal === 'delegate') return error('service_not_offered');
    if (!mayMintServiceCode(session.user.role, existing.firm.activePartners)) {
      return refused(
        approved.principal === 'both'
          ? `Only a partner connects ${approved.name} for the whole firm. You can connect it for yourself from the app.`
          : `Only a partner connects ${approved.name} for the whole firm.`,
        approved.name,
      );
    }
    return { view: 'connect', params, scopes: fit.scopes, facts: existing, manifest: approved, host };
  }

  if (params.grant === 'user') return error('not_installed');
  // A trusted catalog listing this address pins the manifest to the digest it
  // lists. Without one, it is an install by address, which the operator may
  // have turned off: refused before anything is fetched.
  const listed = matchConnectedListing(await loadCatalogListings(), params.clientId, params.manifestUrl);
  if (!listed && !(await manifestUrlInstallsAllowed())) return error('manifest_url_installs_disabled');

  const loaded = await loadConnectedManifest(firmId, params.manifestUrl);
  if (!loaded.ok) return error(loaded.error, loaded.problems);
  if (listed && loaded.sha256 !== listed.version.sha256) return error('manifest_mismatch');
  const revoked = (await loadRevocations()).get(loaded.manifest.id);
  if (revoked && isVersionRevoked(loaded.manifest.version, revoked.versions)) return error('app_revoked');
  const fit = fitToManifest(params, loaded.manifest);
  if (!fit.ok) return error(fit.error);

  const facts = await newConnectedFacts(firmId, loaded);
  const change = installOrRequest(facts, session, facts.consentHash);
  const decision = decideAppChange(changeInput(facts, session, change, facts.consentHash));
  if (!decision.ok) return refused(decision.message, loaded.manifest.name);
  return {
    view: change.kind === 'request' ? 'request' : 'install',
    params,
    scopes: fit.scopes,
    facts,
    manifest: loaded.manifest,
    host: loaded.host,
    manifestSha256: loaded.sha256,
    change,
    catalog: listed ? await catalogProvenance(loaded.manifest.id, loaded.url, loaded.sha256) : null,
  };
}
