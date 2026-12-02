import { getServiceDbForFirm } from '@/lib/tenancy/service-db';
import { upsertAppAgent } from '@/lib/platform/firms';
import type { ConnectedManifest } from '@/lib/apps/connected-manifest';
import { appAgentId, isAutonomy } from './autonomy';
import { agentLabels } from './registry';
import type { Autonomy } from './types';

/*
 * The agents a connected app brings, in the firm that installed it
 * (docs/rfcs/0001-implementation-spec.md, I2–I3). Registered on install: the
 * global `agents` row from the manifest (lib/platform/firms.ts), and this
 * firm's own answer in `installation_agents`, which starts at `propose`
 * because a partner approved an app that suggests. A partner, an admin or a
 * solo lawyer may turn each one down from there; removing the app turns them
 * all off and lets its waiting suggestions lapse.
 *
 * `installation_agents` is deny-by-default: read and written here, on the
 * firm's scoped client, after the route has checked the person.
 */

export interface InstallationAgent {
  agentId: string;
  key: string;
  name: string;
  description: string;
  autonomy: Autonomy;
  changedBy: string;
  changedAt: string;
}

/**
 * Make the installation's agents what its approved manifest declares: each one
 * registered globally and present for the firm (a new one at `propose`, an
 * existing one left as the firm set it) with the kinds it was approved to
 * suggest, and one the manifest no longer declares removed, which is `disabled`.
 */
export async function syncInstallationAgents(
  firmId: string,
  installationId: string,
  manifest: ConnectedManifest,
  actorId: string,
): Promise<void> {
  const db = getServiceDbForFirm(firmId);
  const declared = (manifest.agents ?? []).map((a) => ({ ...a, id: appAgentId(manifest.id, a.key) }));
  for (const a of declared) await upsertAppAgent(a.id, { name: a.name, description: a.description });

  if (declared.length > 0) {
    const { error } = await db.from('installation_agents').upsert(
      declared.map((a) => ({
        firm_id: firmId, installation_id: installationId, agent_id: a.id, autonomy: 'propose', proposes: [...a.proposes].sort(), changed_by: actorId,
      })),
      { onConflict: 'firm_id,installation_id,agent_id', ignoreDuplicates: true },
    );
    if (error) throw new Error(`installation_agents write failed: ${error.message}`);
    for (const a of declared) {
      const { error: kindsError } = await db.from('installation_agents')
        .update({ proposes: [...a.proposes].sort() })
        .eq('installation_id', installationId)
        .eq('agent_id', a.id);
      if (kindsError) throw new Error(`installation_agents write failed: ${kindsError.message}`);
    }
  }

  const { data: rows, error: readError } = await db.from('installation_agents').select('agent_id').eq('installation_id', installationId);
  if (readError) throw new Error(`installation_agents read failed: ${readError.message}`);
  const keep = new Set(declared.map((a) => a.id));
  const gone = ((rows ?? []) as { agent_id: string }[]).map((r) => r.agent_id).filter((id) => !keep.has(id));
  if (gone.length > 0) {
    const { error } = await db.from('installation_agents').delete().eq('installation_id', installationId).in('agent_id', gone);
    if (error) throw new Error(`installation_agents delete failed: ${error.message}`);
  }
}

/**
 * Removing an app: every agent it brought is off for this firm, and its
 * suggestions still waiting lapse, so nothing it filed can be accepted once
 * the app is gone. Idempotent.
 */
export async function disableInstallationAgents(firmId: string, installationId: string, by: string): Promise<void> {
  const db = getServiceDbForFirm(firmId);
  const now = new Date().toISOString();
  const { error } = await db.from('installation_agents')
    .update({ autonomy: 'disabled', changed_by: by, changed_at: now })
    .eq('installation_id', installationId)
    .neq('autonomy', 'disabled');
  if (error) throw new Error(`installation_agents switch-off failed: ${error.message}`);
  const { error: lapseError } = await db.from('agent_proposals')
    .update({ expires_at: now })
    .eq('installation_id', installationId)
    .eq('status', 'pending')
    .or(`expires_at.is.null,expires_at.gt.${now}`);
  if (lapseError) throw new Error(`agent_proposals lapse failed: ${lapseError.message}`);
}

/** The installation's agents, with what the firm lets each do, for its app page. */
export async function listInstallationAgents(firmId: string, installationId: string): Promise<InstallationAgent[]> {
  const { data, error } = await getServiceDbForFirm(firmId)
    .from('installation_agents')
    .select('agent_id, autonomy, changed_by, changed_at')
    .eq('installation_id', installationId)
    .order('agent_id');
  if (error) throw new Error(`installation_agents read failed: ${error.message}`);
  const rows = (data ?? []) as { agent_id: string; autonomy: string; changed_by: string; changed_at: string }[];
  const labels = await agentLabels(rows.map((r) => r.agent_id));
  return rows.map((r) => ({
    agentId: r.agent_id,
    key: r.agent_id.slice(r.agent_id.lastIndexOf(':') + 1),
    name: labels.get(r.agent_id)?.name ?? r.agent_id,
    description: labels.get(r.agent_id)?.description ?? '',
    autonomy: isAutonomy(r.autonomy) ? r.autonomy : 'disabled',
    changedBy: r.changed_by,
    changedAt: r.changed_at,
  }));
}

/** Set what one agent may do in this installation. Null when the installation has no such agent. */
export async function setInstallationAgentAutonomy(
  firmId: string,
  installationId: string,
  agentId: string,
  autonomy: Autonomy,
  by: string,
): Promise<{ before: Autonomy; after: Autonomy } | null> {
  const db = getServiceDbForFirm(firmId);
  const { data: current, error: readError } = await db.from('installation_agents')
    .select('autonomy').eq('installation_id', installationId).eq('agent_id', agentId).maybeSingle();
  if (readError) throw new Error(`installation_agents read failed: ${readError.message}`);
  if (!current) return null;
  const { error } = await db.from('installation_agents')
    .update({ autonomy, changed_by: by, changed_at: new Date().toISOString() })
    .eq('installation_id', installationId)
    .eq('agent_id', agentId);
  if (error) throw new Error(`installation_agents update failed: ${error.message}`);
  return { before: isAutonomy(current.autonomy) ? current.autonomy : 'disabled', after: autonomy };
}
