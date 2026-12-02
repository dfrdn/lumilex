import type { UserRole } from '@/lib/queries/team';

/*
 * Who may make, see and revoke an internal app's API keys. Pure, like the
 * install rule it sits beside: the page asks it which buttons to show and the
 * routes ask it again.
 *
 * A key is not a consent. A partner (or a solo lawyer) already approved what
 * the app may do when it was installed; a key only lets the firm's own
 * software use that grant. So these are role checks, and super_user passes
 * them like every role check:
 *
 *   make   partner, admin, super_user, or a lawyer in a firm with no active partner
 *   see    the same people
 *   revoke the same people, and on any installation whatever its state:
 *          narrowing is always allowed
 *
 * Only an active internal installation is given a new key.
 */

export type KeyAction = 'create' | 'list' | 'revoke';

export type KeyRefusal = 'inactive' | 'role_cannot_manage_keys' | 'not_installed' | 'not_internal';

export interface KeyChangeInput {
  action: KeyAction;
  actor: { role: UserRole; active: boolean };
  firm: { activePartners: number };
  installation: { kind: string; status: string };
}

export type KeyDecision = { ok: true } | { ok: false; reason: KeyRefusal; message: string };

export const KEY_REFUSAL_TEXT: Record<KeyRefusal, string> = {
  inactive: 'Your account is not active.',
  role_cannot_manage_keys: 'Only a partner or an admin manages API keys.',
  not_installed: 'This app isn’t installed, so it can’t be given a key.',
  not_internal: 'Only your firm’s own apps are given keys here.',
};

function refuse(reason: KeyRefusal): KeyDecision {
  return { ok: false, reason, message: KEY_REFUSAL_TEXT[reason] };
}

export function decideKeyChange(input: KeyChangeInput): KeyDecision {
  if (!input.actor.active) return refuse('inactive');
  if (input.installation.kind !== 'internal') return refuse('not_internal');

  const role = input.actor.role;
  const solo = input.firm.activePartners === 0;
  const may = role === 'partner' || role === 'admin' || role === 'super_user' || (role === 'lawyer' && solo);
  if (!may) return refuse('role_cannot_manage_keys');

  if (input.action === 'create' && input.installation.status !== 'active') return refuse('not_installed');
  return { ok: true };
}

/** How long a key lives unless asked otherwise, and the most it may. */
export const DEFAULT_KEY_DAYS = 90;
export const MAX_KEY_DAYS = 366;
/** How long a replaced key keeps working when rotated with an overlap. */
export const ROTATION_OVERLAP_HOURS = 24;
