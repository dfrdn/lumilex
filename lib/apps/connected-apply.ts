import { getServiceDbForFirm } from '@/lib/tenancy/service-db';
import { createServiceAccount, deactivateServiceAccount } from '@/lib/api/service-accounts';
import { revokePrincipalTokens } from '@/lib/oauth/tokens';
import { revokeAllDelegates } from './delegates';
import { syncInstallationAgents } from '@/lib/agents/app-agents';
import type { AppChangeEffect } from './install-rule';
import { connectedConsentDocument, manifestScopeList, type ConnectedManifest } from './connected-manifest';
import { storeConnectedIcon } from './connected';
import { placementHosts } from './panels';
import type { AppFacts } from './state';
import { recordCatalogProvenance } from './catalog-provenance';

/*
 * What a connected app's change does besides the install row
 * (docs/rfcs/0001-implementation-spec.md, G3). apply_app_change pins the
 * manifest, the client keys and the redirects with the grant, in one
 * transaction; the account the app acts as lives in GoTrue as well as a table,
 * so it is made after the installation exists, and the installation is taken
 * out again when it cannot be — the internal-app shape.
 */

/** The columns apply_app_change writes for a connected app: the grant, and what is pinned with it. */
export function connectedInstallFields(effect: AppChangeEffect, facts: AppFacts): Record<string, unknown> {
  const c = facts.connected;
  if (!c || !['install', 'approve', 'reconsent', 'narrow', 'request'].includes(effect)) return {};
  const m = c.manifest;
  return {
    app_version: m.version,
    ...(effect === 'request' ? {} : {
      granted_scopes: manifestScopeList(m),
      webhook_hosts: [...(m.webhookHosts ?? [])].sort(),
      event_types: [...(m.events ?? [])].sort(),
    }),
    connected: {
      manifest: m,
      manifest_url: c.manifestUrl,
      manifest_sha256: c.sha256,
      client_jwks: m.jwks,
      redirect_uris: [...m.redirectUris],
      panel_hosts: placementHosts(m),
      principal_mode: m.principal,
    },
  };
}

/** The consent document an installation was approved with, for diffing a newer manifest against it. */
export function approvedDocument(facts: AppFacts): ReturnType<typeof connectedConsentDocument> | null {
  const c = facts.connected;
  return c?.approved ? connectedConsentDocument(c.approved, c.host) : null;
}

const needsAccount = (m: ConnectedManifest) => m.principal !== 'delegate';

export async function afterConnectedChange(input: {
  firmId: string;
  effect: AppChangeEffect;
  installationId: string;
  facts: AppFacts;
  actorId: string;
}): Promise<void> {
  const { firmId, effect, installationId, facts, actorId } = input;
  const c = facts.connected;
  if (!c) return;
  const db = getServiceDbForFirm(firmId);
  const m = c.manifest;

  if (effect === 'install' || effect === 'approve') {
    // The account and the agents are part of the installation: when either
    // cannot be made, the installation is taken out again rather than left
    // active with an account that cannot sign in or agents that cannot file.
    let failed = 'Its service account could not be created.';
    let accountId: string | null = null;
    try {
      if (needsAccount(m)) {
        accountId = await createServiceAccount(
          firmId, installationId, { kind: 'service', role: m.serviceRole!, name: `${m.name} (app)` }, actorId,
        );
        const { error } = await db.from('app_installations').update({ service_account_id: accountId }).eq('id', installationId);
        if (error) throw new Error(error.message);
      }
      failed = 'Its agents could not be registered.';
      await syncInstallationAgents(firmId, installationId, m, actorId);
    } catch (err) {
      await db.rpc('apply_app_change', {
        p_firm_id: firmId,
        p_effect: 'uninstall',
        p_app_ids: [facts.app.id],
        p_feature: null,
        p_expected: { installation: 'active' },
        p_install: { removed_by: 'system' },
        p_consent: { action: 'uninstall', actor_type: 'system', actor_name: 'Lumilex', note: failed },
        p_request_id: null,
      });
      if (accountId) await deactivateServiceAccount(firmId, accountId);
      throw err;
    }
    await storeConnectedIcon(firmId, m.id, m.icon.png_base64);
    await recordCatalogProvenance(firmId, installationId, { appId: m.id, manifestUrl: c.manifestUrl, sha256: c.sha256 }, 'install');
    return;
  }

  if (effect === 'reconsent') {
    const row = facts.installations[0];
    // Whom the app acts as is part of what was approved. A principal the new
    // manifest no longer offers stops now, tokens and all: approving "acts
    // only as each person who connects it" must not leave the firm-wide
    // account working, nor the reverse.
    if (!needsAccount(m) && row?.serviceAccountId) {
      await revokePrincipalTokens(firmId, row.serviceAccountId, actorId, 'principal_withdrawn');
      await deactivateServiceAccount(firmId, row.serviceAccountId);
      const { error } = await db.from('app_installations').update({ service_account_id: null }).eq('id', installationId);
      if (error) throw new Error(`app_installations update failed: ${error.message}`);
    }
    if (m.principal === 'service') await revokeAllDelegates(firmId, installationId, actorId, 'principal_withdrawn');
    if (needsAccount(m)) {
      if (row?.serviceAccountId) {
        const { error } = await db.from('service_accounts').update({ role: m.serviceRole }).eq('id', row.serviceAccountId).eq('kind', 'service');
        if (error) throw new Error(`service account role update failed: ${error.message}`);
      } else {
        const accountId = await createServiceAccount(
          firmId, installationId, { kind: 'service', role: m.serviceRole!, name: `${m.name} (app)` }, actorId,
        );
        const { error } = await db.from('app_installations').update({ service_account_id: accountId }).eq('id', installationId);
        if (error) throw new Error(`app_installations update failed: ${error.message}`);
      }
    }
    await storeConnectedIcon(firmId, m.id, m.icon.png_base64);
    await syncInstallationAgents(firmId, installationId, m, actorId);
    await recordCatalogProvenance(firmId, installationId, { appId: m.id, manifestUrl: c.manifestUrl, sha256: c.sha256 }, 'reconsent');
  }
}
