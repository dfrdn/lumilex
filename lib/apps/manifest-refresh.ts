import { getServiceDbForFirm } from '@/lib/tenancy/service-db';
import { logAudit } from '@/lib/audit';
import { createNotificationsBatch } from '@/lib/notifications';
import { instanceHosts } from '@/lib/webhooks/endpoints';
import { fetchManifest } from './connected';
import {
  connectedConsentDocument, connectedDisclosures, manifestHost, manifestScopeList, parseConnectedManifest, type ConnectedManifest,
} from './connected-manifest';
import { placementHosts } from './panels';
import { consentHash } from './consent-hash';
import { storedManifest } from './state';
import { decideManifestRefresh } from './manifest-refresh-rule';
import { emitLifecycleEvent } from '@/lib/webhooks/deliver';
import { syncInstallationAgents } from '@/lib/agents/app-agents';

/*
 * Once a day, each installed connected app's manifest is fetched again
 * (docs/rfcs/0001-implementation-spec.md, G3) and set beside what a partner
 * approved. What that means is decided by decideManifestRefresh
 * (manifest-refresh-rule.ts); this is the IO around it:
 *
 *   the same      nothing to do but note the check — and drop a wider
 *                 manifest left waiting, when the publisher has gone back;
 *   no change to what was consented (a new version number, or new keys —
 *                 rotating keys is ordinary hygiene): the manifest and keys
 *                 are taken and the change audited;
 *   narrower      applied at once, as the system (apply_app_change `narrow`,
 *                 which can only take away), and every live token's scopes
 *                 shrink to the new grant;
 *   wider         kept waiting in `pending_manifest`, the partners told and
 *                 the app sent `app.reconsent_required`. The grant stays as
 *                 approved, and a call that needs one of the new scopes gets
 *                 403 `scope_not_granted` with the page to approve it on;
 *   unreachable   or no longer valid: counted, and after 14 days of failing
 *                 the partners are told once.
 *
 * The fetch takes up to five seconds, and a partner may approve or the row
 * change meanwhile. Every write is conditional on the digests this run read,
 * and one that finds the row changed writes nothing: the run is `skipped`,
 * and tomorrow's starts from what is there.
 */

const FAILURE_NOTICE_DAYS = 14;

export type RefreshOutcome = 'unchanged' | 'updated' | 'narrowed' | 'needs_reconsent' | 'failed' | 'skipped';

interface Row {
  id: string;
  app_id: string;
  manifest: unknown;
  manifest_url: string;
  manifest_sha256: string | null;
  pending_manifest_sha256: string | null;
  granted_scopes: string[];
  manifest_failures: number;
  manifest_failing_since: string | null;
  manifest_failure_notified_at: string | null;
}

async function partners(firmId: string): Promise<string[]> {
  const db = getServiceDbForFirm(firmId);
  const { data: p } = await db.from('team').select('person_id').eq('active', true).eq('role', 'partner');
  const ids = ((p ?? []) as { person_id: string }[]).map((r) => r.person_id);
  if (ids.length > 0) return ids;
  // A firm with no partner: its lawyers install apps, so they are told.
  const { data: l } = await db.from('team').select('person_id').eq('active', true).eq('role', 'lawyer');
  return ((l ?? []) as { person_id: string }[]).map((r) => r.person_id);
}

/** Tell the people who install apps in this firm (its partners, or its lawyers when it has none). */
export async function tellInstallers(firmId: string, appId: string, title: string, body: string): Promise<void> {
  const ids = await partners(firmId);
  await createNotificationsBatch(
    ids.map((person_id) => ({ person_id, type: 'app_change' as const, title, body, href: `/dashboard/apps/${appId}`, entity_id: appId })),
    firmId,
  );
}

function audit(firmId: string, appId: string, name: string, action: string, newValue: unknown): void {
  logAudit({
    firmId, entityType: 'App', entityId: appId, entityName: name, action,
    newValue: JSON.stringify(newValue), performedBy: 'system', performedByName: 'Lumilex',
  });
}

/** Every installed connected app of one firm, checked. */
export async function refreshFirmManifests(firmId: string): Promise<Record<RefreshOutcome, number>> {
  const db = getServiceDbForFirm(firmId);
  const counts: Record<RefreshOutcome, number> = { unchanged: 0, updated: 0, narrowed: 0, needs_reconsent: 0, failed: 0, skipped: 0 };
  const { data, error } = await db
    .from('app_installations')
    .select('id, app_id, manifest, manifest_url, manifest_sha256, pending_manifest_sha256, granted_scopes, manifest_failures, manifest_failing_since, manifest_failure_notified_at')
    .eq('kind', 'connected')
    .eq('status', 'active');
  if (error) throw new Error(`app_installations read failed: ${error.message}`);
  const rows = (data ?? []) as Row[];
  if (rows.length === 0) return counts;
  const instance = await instanceHosts(firmId);
  for (const row of rows) counts[await refreshOne(firmId, row, instance)]++;
  return counts;
}

async function refreshOne(firmId: string, row: Row, instance: string[]): Promise<RefreshOutcome> {
  const db = getServiceDbForFirm(firmId);
  const now = new Date();
  const approved = storedManifest(row.manifest);
  const host = manifestHost(row.manifest_url);
  if (!approved || !host) return 'failed';

  /** Write to the row only while it holds the digests this run read; false when it no longer does. */
  const write = async (fields: Record<string, unknown>): Promise<boolean> => {
    let q = db.from('app_installations').update(fields).eq('id', row.id).eq('status', 'active');
    q = row.manifest_sha256 === null ? q.is('manifest_sha256', null) : q.eq('manifest_sha256', row.manifest_sha256);
    q = row.pending_manifest_sha256 === null ? q.is('pending_manifest_sha256', null) : q.eq('pending_manifest_sha256', row.pending_manifest_sha256);
    const { data, error } = await q.select('id');
    if (error) throw new Error(`app_installations update failed: ${error.message}`);
    return (data ?? []).length === 1;
  };

  const fetched = await fetchManifest(row.manifest_url, instance);
  const parsed = fetched.ok ? parseConnectedManifest(fetched.raw, { manifestUrl: row.manifest_url, instanceHosts: instance }) : null;
  if (!fetched.ok || !parsed?.ok || parsed.manifest.id !== row.app_id) {
    const since = row.manifest_failing_since ?? now.toISOString();
    const overdue = now.getTime() - new Date(since).getTime() >= FAILURE_NOTICE_DAYS * 24 * 60 * 60 * 1000;
    const notify = overdue && !row.manifest_failure_notified_at;
    const wrote = await write({
      last_manifest_check_at: now.toISOString(),
      manifest_failures: row.manifest_failures + 1,
      manifest_failing_since: since,
      ...(notify ? { manifest_failure_notified_at: now.toISOString() } : {}),
    });
    if (!wrote) return 'skipped';
    if (notify) {
      await tellInstallers(firmId, row.app_id, `${approved.name}’s manifest has not been readable for ${FAILURE_NOTICE_DAYS} days`,
        'It keeps what you approved. Its maker may have moved or retired it: check with them, or remove the app.');
    }
    return 'failed';
  }

  const fresh = parsed.manifest;
  const healthy = { last_manifest_check_at: now.toISOString(), manifest_failures: 0, manifest_failing_since: null, manifest_failure_notified_at: null };
  const decision = decideManifestRefresh({
    approved, approvedSha256: row.manifest_sha256, pendingSha256: row.pending_manifest_sha256,
    fresh, freshSha256: fetched.sha256, host,
  });

  switch (decision.kind) {
    case 'unchanged':
    case 'still_waiting':
      if (!(await write(healthy))) return 'skipped';
      return decision.kind === 'unchanged' ? 'unchanged' : 'needs_reconsent';

    case 'withdrawn':
      if (!(await write({ ...healthy, pending_manifest: null, pending_manifest_sha256: null }))) return 'skipped';
      audit(firmId, row.app_id, approved.name, 'reconsent_withdrawn', { version: fresh.version });
      return 'unchanged';

    case 'needs_reconsent': {
      const { diff } = decision;
      if (!(await write({ ...healthy, pending_manifest: fresh, pending_manifest_sha256: fetched.sha256 }))) return 'skipped';
      audit(firmId, row.app_id, approved.name, 'reconsent_required', {
        version: fresh.version, scopes: diff.addedScopes, hosts: diff.addedHosts, disclosures: diff.addedDisclosures.map((d) => d.id),
      });
      await tellInstallers(firmId, row.app_id, `${approved.name} asks for more`,
        'It keeps what you approved until a partner approves the change on its page.');
      await emitLifecycleEvent(firmId, row.id, 'app.reconsent_required').catch((err: unknown) => {
        console.error('[app-manifests] app.reconsent_required could not be queued:', err instanceof Error ? err.message : err);
      });
      return 'needs_reconsent';
    }

    case 'updated': {
      // Nothing a partner consented to reaches further or less far: a new
      // version, new keys, or new wording.
      const wrote = await write({
        ...healthy, manifest: fresh, manifest_sha256: fetched.sha256, client_jwks: fresh.jwks, app_version: fresh.version,
        pending_manifest: null, pending_manifest_sha256: null,
      });
      if (!wrote) return 'skipped';
      await syncInstallationAgents(firmId, row.id, fresh, 'system');
      audit(firmId, row.app_id, approved.name, decision.keysRotated ? 'keys_rotated' : 'manifest_updated', {
        version: fresh.version, kids: fresh.jwks.keys.map((k) => k.kid),
      });
      return 'updated';
    }

    case 'narrowed': {
      const { diff } = decision;
      const after = connectedConsentDocument(fresh, host);
      const { error } = await db.rpc('apply_app_change', {
        p_firm_id: firmId,
        p_effect: 'narrow',
        p_app_ids: [row.app_id],
        p_feature: null,
        p_expected: { installation: 'active', grant: { granted_scopes: row.granted_scopes, manifest_sha256: row.manifest_sha256 } },
        p_install: narrowFields(fresh, row.manifest_url, fetched.sha256),
        p_consent: {
          action: 'narrow', actor_type: 'system', actor_name: 'Lumilex',
          consent_hash: consentHash(after), consent: after,
        },
        p_request_id: null,
      });
      if (error) {
        if (error.code === 'PT409') return 'skipped';
        console.error('[app-manifests] narrow failed:', error.message);
        return 'failed';
      }
      await db.from('app_installations').update(healthy).eq('id', row.id).eq('manifest_sha256', fetched.sha256);
      await shrinkTokens(firmId, row.id, manifestScopeList(fresh));
      await syncInstallationAgents(firmId, row.id, fresh, 'system');
      audit(firmId, row.app_id, approved.name, 'narrowed', { scopes: diff.removedScopes, hosts: diff.removedHosts });
      return 'narrowed';
    }
  }
}

function narrowFields(m: ConnectedManifest, url: string, sha256: string): Record<string, unknown> {
  return {
    app_version: m.version,
    granted_scopes: manifestScopeList(m),
    webhook_hosts: [...(m.webhookHosts ?? [])].sort(),
    event_types: [...(m.events ?? [])].sort(),
    granted_disclosures: connectedDisclosures(m),
    connected: {
      manifest: m, manifest_url: url, manifest_sha256: sha256, client_jwks: m.jwks,
      redirect_uris: [...m.redirectUris], panel_hosts: placementHosts(m), principal_mode: m.principal,
    },
  };
}

/** Every live token of the installation keeps only scopes still granted. */
async function shrinkTokens(firmId: string, installationId: string, granted: readonly string[]): Promise<void> {
  const db = getServiceDbForFirm(firmId);
  const { data } = await db
    .from('api_tokens')
    .select('id, scopes')
    .eq('installation_id', installationId)
    .is('revoked_at', null)
    .gt('expires_at', new Date().toISOString())
    .limit(1000);
  for (const t of (data ?? []) as { id: string; scopes: string[] }[]) {
    const kept = t.scopes.filter((s) => granted.includes(s));
    if (kept.length !== t.scopes.length) await db.from('api_tokens').update({ scopes: kept }).eq('id', t.id);
  }
}
