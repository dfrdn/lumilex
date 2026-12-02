import type { AgentRecord, Autonomy } from './types';

/*
 * How far an agent may go, decided from two answers
 * (docs/rfcs/0001-implementation-spec.md, I3). Pure and client-safe.
 *
 *   - the platform's, on the global `agents` row: the ceiling for every firm
 *     (and the only answer for a built-in agent);
 *   - the firm's, on `installation_agents`, for an agent a connected app
 *     brings: set by a partner, an admin or a solo lawyer.
 *
 * The effective tier is the lower of the two. Either missing, or the app's
 * installation not active, is `disabled`: an agent nobody registered is off,
 * never unrestricted. There is no tier above `propose`.
 */

export const AUTONOMY_ORDER: readonly Autonomy[] = ['disabled', 'read_only', 'propose'];

export const AUTONOMY_LABELS: Record<Autonomy, string> = {
  propose: 'May suggest',
  read_only: 'Paused',
  disabled: 'Off',
};

export function isAutonomy(value: unknown): value is Autonomy {
  return typeof value === 'string' && (AUTONOMY_ORDER as readonly string[]).includes(value);
}

/** The lower of two tiers. */
export function lowerAutonomy(a: Autonomy, b: Autonomy): Autonomy {
  return AUTONOMY_ORDER.indexOf(a) <= AUTONOMY_ORDER.indexOf(b) ? a : b;
}

export interface AutonomyInputs {
  /** The global `agents` row's tier, or null when the agent is not registered. */
  platform: Autonomy | null;
  /**
   * For an app's agent: the firm's tier for this installation (null when it has
   * no row), and whether the installation is active. Absent for a built-in agent.
   */
  installation?: { autonomy: Autonomy | null; active: boolean };
}

export function effectiveAutonomy(inputs: AutonomyInputs): Autonomy {
  if (!inputs.platform || !isAutonomy(inputs.platform)) return 'disabled';
  if (!inputs.installation) return inputs.platform;
  const { autonomy, active } = inputs.installation;
  if (!active || !autonomy || !isAutonomy(autonomy)) return 'disabled';
  return lowerAutonomy(inputs.platform, autonomy);
}

// ── Ids of the agents apps bring ──────────────────────────────────────

const KEY = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const APP_PREFIX = 'app:';

/** `app:<appId>:<agentKey>`: one global row per agent a published manifest declares. */
export function appAgentId(appId: string, agentKey: string): string {
  return `${APP_PREFIX}${appId}:${agentKey}`;
}

export function isAgentKey(value: string): boolean {
  return value.length >= 1 && value.length <= 40 && KEY.test(value);
}

/** The app and key of an app agent's id, or null for a built-in agent's id or anything malformed. */
export function parseAppAgentId(agentId: string): { appId: string; agentKey: string } | null {
  if (!agentId.startsWith(APP_PREFIX)) return null;
  const rest = agentId.slice(APP_PREFIX.length);
  const at = rest.lastIndexOf(':');
  if (at <= 0) return null;
  const appId = rest.slice(0, at);
  const agentKey = rest.slice(at + 1);
  return isAgentKey(agentKey) && !appId.includes(':') ? { appId, agentKey } : null;
}

export function isAppAgentId(agentId: string): boolean {
  return parseAppAgentId(agentId) !== null;
}

/**
 * True when the agent may file a suggestion of this kind. A built-in agent's
 * kinds are its code's; an app's agent may file only the kinds its approved
 * manifest declares for it, and none when they were never recorded.
 */
export function mayProposeKind(agent: Pick<AgentRecord, 'id' | 'proposes'>, kind: string): boolean {
  return !isAppAgentId(agent.id) || (agent.proposes ?? []).includes(kind);
}

// ── Who may switch an app's agent ─────────────────────────────────────

/**
 * Switching what an installed app's agent may do is the uninstall rule's role
 * check (0.5): a partner, an admin, a super_user, or a lawyer when the firm has
 * no active partner. Turning one off is always narrowing; turning one back on
 * only returns it to what a partner approved at install.
 */
export function maySwitchAgents(role: string | null | undefined, activePartners: number): boolean {
  if (role === 'partner' || role === 'admin' || role === 'super_user') return true;
  return role === 'lawyer' && activePartners === 0;
}
