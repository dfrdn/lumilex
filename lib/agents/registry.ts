import { getSupabase } from '@/lib/supabase';
import { getServiceDbForFirm } from '@/lib/tenancy/service-db';
import { effectiveAutonomy, isAppAgentId, isAutonomy } from './autonomy';
import type { AgentRecord, Autonomy } from './types';

/** Known built-in agent ids. Adding one means adding a row to `agents` too. Apps' agents are `app:<appId>:<key>`. */
export const AGENT_IDS = {
  assistant: 'lumilex-assistant',
} as const;

/** Where an app's agent runs: the firm and the installation that brought it. */
export interface AgentScope {
  firmId: string;
  installationId: string;
}

/**
 * Load an agent's registry row with its effective autonomy. Returns null if
 * the agent isn't registered — an unregistered agent is treated as disabled,
 * not as unrestricted.
 *
 * A built-in agent's tier is its global row's. An app's agent
 * (`app:<appId>:<key>`) needs the installation it runs in: its tier is the
 * lower of the platform's row and the firm's `installation_agents` row, and is
 * `disabled` when the firm has none or the installation is not active. Asked
 * without one, an app's agent is not found. An app's agent also carries the
 * kinds its approved manifest lets it suggest.
 *
 * Service-role: the registry is consulted from cron and API paths with no
 * person's JWT. `agents` is global; the firm's answer is read on its scoped client.
 */
export async function getAgent(agentId: string, scope?: AgentScope): Promise<AgentRecord | null> {
  const appAgent = isAppAgentId(agentId);
  if (appAgent && !scope) return null;

  const { data } = await getSupabase()
    .from('agents')
    .select('id, name, description, autonomy, supervisor_person_id')
    .eq('id', agentId)
    .maybeSingle();
  if (!data) return null;
  const platform = isAutonomy(data.autonomy) ? (data.autonomy as Autonomy) : null;

  let autonomy: Autonomy = effectiveAutonomy({ platform });
  let supervisor = (data.supervisor_person_id as string | null) ?? null;
  let proposes: string[] = [];
  if (appAgent && scope) {
    const db = getServiceDbForFirm(scope.firmId);
    const [{ data: firmRow }, { data: installation }] = await Promise.all([
      db.from('installation_agents')
        .select('autonomy, supervisor_person_id, proposes')
        .eq('installation_id', scope.installationId)
        .eq('agent_id', agentId)
        .maybeSingle(),
      db.from('app_installations').select('status').eq('id', scope.installationId).maybeSingle(),
    ]);
    autonomy = effectiveAutonomy({
      platform,
      installation: {
        autonomy: isAutonomy(firmRow?.autonomy) ? (firmRow!.autonomy as Autonomy) : null,
        active: installation?.status === 'active',
      },
    });
    supervisor = (firmRow?.supervisor_person_id as string | null | undefined) ?? null;
    proposes = Array.isArray(firmRow?.proposes) ? (firmRow!.proposes as string[]) : [];
  }

  return {
    id: data.id,
    name: data.name,
    description: data.description,
    autonomy,
    supervisorPersonId: supervisor,
    ...(appAgent && scope ? { installationId: scope.installationId, proposes } : {}),
  };
}

/** True when the agent may file proposals. */
export function canPropose(agent: AgentRecord): boolean {
  return agent.autonomy === 'propose';
}

/** True when the agent is switched off entirely. */
export function isDisabled(agent: AgentRecord | null): boolean {
  return !agent || agent.autonomy === 'disabled';
}

/** Names and descriptions of agents by id, from the global registry, for showing who suggested what. */
export async function agentLabels(ids: readonly string[]): Promise<Map<string, { name: string; description: string }>> {
  const unique = [...new Set(ids)].filter(Boolean);
  if (unique.length === 0) return new Map();
  const { data, error } = await getSupabase().from('agents').select('id, name, description').in('id', unique.slice(0, 100));
  if (error) throw new Error(`agents read failed: ${error.message}`);
  return new Map(((data ?? []) as { id: string; name: string; description: string }[]).map((a) => [a.id, { name: a.name, description: a.description }]));
}
