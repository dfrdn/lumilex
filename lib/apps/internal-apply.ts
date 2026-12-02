import { getServiceDbForFirm } from '@/lib/tenancy/service-db';
import { createServiceAccount } from '@/lib/api/service-accounts';
import type { AppChangeEffect } from './install-rule';
import type { InternalAppSpec } from './internal';
import type { AppFacts } from './state';

/*
 * What an internal app's change does besides the install row
 * (docs/rfcs/0001-implementation-spec.md, D3). apply_app_change writes the
 * installation, the grant and the consent; the account the app acts as lives
 * in GoTrue as well as a table, which no SQL transaction reaches. So it is
 * made after the installation exists, and the installation is removed again
 * when it cannot be.
 */

/** The grant columns apply_app_change writes for an internal app. */
export function internalInstallFields(effect: AppChangeEffect, spec: InternalAppSpec): Record<string, unknown> {
  if (!['install', 'approve', 'reconsent', 'narrow'].includes(effect)) return {};
  return { granted_scopes: spec.scopes, webhook_hosts: spec.webhookHosts, event_types: spec.eventTypes };
}

export async function afterInternalChange(input: {
  firmId: string;
  effect: AppChangeEffect;
  installationId: string;
  facts: AppFacts;
  actorId: string;
}): Promise<void> {
  const { firmId, effect, installationId, facts, actorId } = input;
  const spec = facts.internal?.spec;
  if (!spec) return;
  const db = getServiceDbForFirm(firmId);

  if (effect === 'install' || effect === 'approve') {
    try {
      const accountId = await createServiceAccount(
        firmId,
        installationId,
        { kind: 'service', role: spec.role, name: `${spec.name} (app)` },
        actorId,
      );
      const { error } = await db.from('app_installations').update({ service_account_id: accountId }).eq('id', installationId);
      if (error) throw new Error(error.message);
    } catch (err) {
      // Take the installation back out, as the system: an app with no account
      // could never be given a key, and an "installed" row would say otherwise.
      await db.rpc('apply_app_change', {
        p_firm_id: firmId,
        p_effect: 'uninstall',
        p_app_ids: [facts.app.id],
        p_feature: null,
        p_expected: { installation: 'active' },
        p_install: { removed_by: 'system' },
        p_consent: { action: 'uninstall', actor_type: 'system', actor_name: 'Lumilex', note: 'Its service account could not be created.' },
        p_request_id: null,
      });
      throw err;
    }
    return;
  }
}
