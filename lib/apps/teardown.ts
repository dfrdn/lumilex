import { getServiceDbForFirm } from '@/lib/tenancy/service-db';
import { deactivateServiceAccount } from '@/lib/api/service-accounts';
import { revokeInstallationKeys } from '@/lib/api/keys';
import { emitLifecycleEvent } from '@/lib/webhooks/deliver';
import { disableInstallationAgents } from '@/lib/agents/app-agents';

/** How long removing an app waits for its endpoints to hear `app.uninstalled`. */
const UNINSTALLED_SEND_MS = 5_000;

/*
 * What removing an app with access of its own stops, before the installation
 * row says it is gone (docs/rfcs/0001-implementation-spec.md, G3). Every
 * token the installation issued (keys, codes, access and refresh tokens), every
 * account it acts as (its own, and each person's delegate: off, banned, cached
 * session dropped), every agent it brought (off, and its waiting suggestions
 * lapsed), and every webhook endpoint — told `app.uninstalled` first,
 * once and best effort, so the app learns it was removed from more than a 401.
 * Idempotent: run again, it finds nothing left to stop. lib/apps/apply.ts calls it for an internal or connected
 * app's uninstall, then apply_app_change removes the installation, so a
 * failure part-way leaves the app with less access, never more.
 */
export async function teardownInstallation(firmId: string, installationId: string, by: string, reason: string): Promise<void> {
  const db = getServiceDbForFirm(firmId);
  await revokeInstallationKeys(firmId, installationId, by, reason);
  await disableInstallationAgents(firmId, installationId, by);

  const { data: accounts, error } = await db
    .from('service_accounts')
    .select('id')
    .eq('installation_id', installationId)
    .eq('active', true);
  if (error) throw new Error(`service_accounts read failed: ${error.message}`);
  for (const a of (accounts ?? []) as { id: string }[]) await deactivateServiceAccount(firmId, a.id);

  const { count: live } = await db
    .from('webhook_endpoints')
    .select('id', { count: 'exact', head: true })
    .eq('installation_id', installationId)
    .eq('active', true);
  if ((live ?? 0) > 0) {
    await emitLifecycleEvent(firmId, installationId, 'app.uninstalled', UNINSTALLED_SEND_MS).catch((err: unknown) => {
      console.error('[apps] app.uninstalled could not be sent:', err instanceof Error ? err.message : err);
    });
  }

  const { error: hookError } = await db
    .from('webhook_endpoints')
    .update({ active: false, disabled_reason: reason })
    .eq('installation_id', installationId)
    .eq('active', true);
  if (hookError) throw new Error(`webhook_endpoints switch-off failed: ${hookError.message}`);
}
