import { getServiceDbForFirm } from '@/lib/tenancy/service-db';
import { logSystemAudit } from '@/lib/audit';
import { emitLifecycleEvent } from '@/lib/webhooks/deliver';
import { isVersionRevoked } from './catalog';
import { listCatalogs } from './catalog-store';
import { loadPlatformSettings, loadRevocations } from './instance-policy';
import { tellInstallers } from './manifest-refresh';
import { storedManifest } from './state';

/*
 * What the catalogs' answers mean for one firm (docs/rfcs/0001-implementation-spec.md,
 * J3), run by /api/cron/app-catalog for every firm with Connected apps after
 * the catalogs are refreshed:
 *
 *   - an installed connected app whose version a trusted catalog revokes is
 *     suspended, when the operator lets revocations suspend
 *     (`auto_suspend_revoked`): its tokens get 403 `app_suspended` from the
 *     next call, it is sent `app.suspended`, the firm's installers are told,
 *     and the change is recorded as the system's, never as a person's or an
 *     app's (`performed_by` `catalog:<id>`). With the switch off it keeps
 *     running and is counted, so the operator sees what a revocation would
 *     have stopped;
 *   - an installation whose manifest no longer has the digest that was
 *     reviewed loses its Verified mark. The mark is display only: nothing a
 *     partner approved widens or narrows with it.
 *
 * Suspension is written on the condition that the row is still active, so a
 * partner removing the app at the same moment wins, and a second run finds
 * nothing left to do.
 */

const SUSPEND_SEND_MS = 5_000;

export interface CatalogApplyOutcome {
  suspended: number;
  /** Revoked, but left running because the operator switched automatic suspension off. */
  revokedRunning: number;
  verifiedCleared: number;
}

interface Row {
  id: string;
  app_id: string;
  app_version: string;
  manifest: unknown;
  manifest_sha256: string | null;
  verified: { manifest_sha256?: string } | null;
}

export type CatalogRowAction = 'suspend' | 'revoked_running' | 'clear_verified' | 'none';

/** Pure: what the catalogs' answers mean for one active connected installation. */
export function catalogRowAction(
  row: Pick<Row, 'app_version' | 'manifest_sha256' | 'verified'>,
  revokedVersions: readonly string[] | null,
  autoSuspendRevoked: boolean,
): CatalogRowAction {
  if (revokedVersions && isVersionRevoked(row.app_version, revokedVersions)) {
    return autoSuspendRevoked ? 'suspend' : 'revoked_running';
  }
  if (row.verified && row.verified.manifest_sha256 !== row.manifest_sha256) return 'clear_verified';
  return 'none';
}

/** Why an operator may not resume a suspended installation (docs/rfcs/0001-implementation-spec.md, K3). */
export type ResumeRefusal = 'not_suspended' | 'not_connected' | 'blocked_by_operator' | 'app_revoked';

export const RESUME_REFUSAL_TEXT: Record<ResumeRefusal, string> = {
  not_suspended: 'It is not suspended.',
  not_connected: 'Only a connected app is suspended by a catalog, so only one is resumed here.',
  blocked_by_operator: 'It is on this instance’s block list. Unblock it first, on Apps.',
  app_revoked: 'A trusted catalog still revokes the version this firm runs. It can be resumed once the revocation is lifted.',
};

/**
 * Pure: whether a suspended installation may run again. The revocation is
 * read with the rule the catalog cron suspends by (`isVersionRevoked` over
 * every trusted catalog's last good copy), so an operator can resume exactly
 * what the next sync would leave running, and nothing the next sync would
 * suspend again.
 */
export function resumeRefusal(
  row: { kind: string; status: string; app_version: string },
  blocked: boolean,
  revokedVersions: readonly string[] | null,
): ResumeRefusal | null {
  if (row.status !== 'suspended') return 'not_suspended';
  if (row.kind !== 'connected') return 'not_connected';
  if (blocked) return 'blocked_by_operator';
  if (revokedVersions && isVersionRevoked(row.app_version, revokedVersions)) return 'app_revoked';
  return null;
}

export async function applyCatalogState(firmId: string): Promise<CatalogApplyOutcome> {
  const db = getServiceDbForFirm(firmId);
  const out: CatalogApplyOutcome = { suspended: 0, revokedRunning: 0, verifiedCleared: 0 };
  const [settings, revocations, { data, error }] = await Promise.all([
    loadPlatformSettings(),
    loadRevocations(),
    db.from('app_installations')
      .select('id, app_id, app_version, manifest, manifest_sha256, verified')
      .eq('kind', 'connected')
      .eq('status', 'active'),
  ]);
  if (error) throw new Error(`app_installations read failed: ${error.message}`);
  const rows = (data ?? []) as Row[];
  if (rows.length === 0) return out;
  const catalogNames = revocations.size > 0 ? new Map((await listCatalogs()).map((c) => [c.id, c.name])) : new Map<string, string>();

  for (const row of rows) {
    const revoked = revocations.get(row.app_id);
    const action = catalogRowAction(row, revoked?.versions ?? null, settings.autoSuspendRevoked);
    if (action === 'revoked_running') out.revokedRunning++;
    if (action === 'suspend' && revoked) {
      if (await suspend(firmId, row, revoked, revoked.catalogId ? catalogNames.get(revoked.catalogId) ?? null : null)) out.suspended++;
    }
    if (action === 'clear_verified') {
      const { data: cleared, error: clearError } = await db.from('app_installations')
        .update({ verified: null }).eq('id', row.id).eq('status', 'active').select('id');
      if (clearError) throw new Error(`app_installations update failed: ${clearError.message}`);
      if ((cleared ?? []).length === 1) out.verifiedCleared++;
    }
  }
  return out;
}

async function suspend(
  firmId: string,
  row: Row,
  revoked: { reason: string; catalogId: string | null; versions: string[] },
  catalogName: string | null,
): Promise<boolean> {
  const db = getServiceDbForFirm(firmId);
  const source = revoked.catalogId ? `catalog:${revoked.catalogId}` : 'catalog';
  const by = catalogName ?? 'A trusted catalog';
  const reason = `${by} revoked version ${row.app_version}: ${revoked.reason}`.slice(0, 500);
  const { data, error } = await db.from('app_installations')
    .update({ status: 'suspended', suspended_reason: reason, pending_manifest: null, pending_manifest_sha256: null })
    .eq('id', row.id)
    .eq('status', 'active')
    .select('id');
  if (error) throw new Error(`app_installations suspend failed: ${error.message}`);
  if ((data ?? []).length !== 1) return false;

  const name = storedManifest(row.manifest)?.name ?? row.app_id;
  const { error: consentError } = await db.from('app_consents').insert({
    app_id: row.app_id, installation_id: row.id, action: 'suspend', actor_type: 'system',
    actor_id: source, actor_name: by, consent_hash: '', consent: {},
  });
  if (consentError) console.error('[app-catalog] suspend consent row failed:', consentError.message);

  logSystemAudit({
    firmId, entityType: 'App', entityId: row.app_id, entityName: name, action: 'suspended_by_catalog',
    newValue: JSON.stringify({ version: row.app_version, reason: revoked.reason, revoked: revoked.versions }),
    performedBy: source, performedByName: by,
  });
  await emitLifecycleEvent(firmId, row.id, 'app.suspended', SUSPEND_SEND_MS).catch((err: unknown) => {
    console.error('[app-catalog] app.suspended could not be sent:', err instanceof Error ? err.message : err);
  });
  await tellInstallers(firmId, row.app_id, `${name} was suspended`,
    `${by} revoked the version your firm runs (${revoked.reason}). Its access stopped. Remove it from Apps; once its maker publishes a fixed version, a partner can install that.`);
  return true;
}
