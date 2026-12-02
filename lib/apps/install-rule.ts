import type { UserRole } from '@/lib/queries/team';
import type { AppKind } from './manifest';

/*
 * Who may change which app, expressed once (docs/rfcs/0001-implementation-spec.md,
 * 0.5). Pure: the Apps page asks it which buttons to show, and every route asks
 * it again before apply_app_change writes anything. Never re-derive any of it
 * at a call site.
 *
 * - Installing, approving, re-consenting and granting a disclosure are
 *   identity decisions: a named person accepts, for the firm, that its data
 *   goes where the app sends it. A partner may; so may an active lawyer in a
 *   firm with no active partner (a solo practice). super_user does not stand
 *   in, and an admin asks a partner instead.
 * - Requesting is a role check: an admin, or super_user.
 * - Uninstalling and narrowing are a role check, and always allowed: a
 *   partner, an admin, super_user, or a solo lawyer, even when the app is
 *   blocked.
 * - An app the firm configures itself (internal, connected) is re-consented
 *   whenever it widens, so re-consent is open to it while it is active; a
 *   built-in is re-consented only when Lumilex changed what it sends out.
 * - A suspended installation can only be uninstalled.
 * - Apps never install apps.
 */

export type AppChange =
  | { kind: 'install' }
  | { kind: 'request' }
  | { kind: 'uninstall' }
  | { kind: 'reconsent' }
  /** An installation's grant shrinks: scopes, hosts or events removed. Always allowed, like uninstall. */
  | { kind: 'narrow' }
  | { kind: 'approve'; requestId: string }
  | { kind: 'decline'; requestId: string }
  | { kind: 'withdraw'; requestId: string }
  | { kind: 'grant_disclosure'; disclosureId: string };

export type InstallationStatus = 'none' | 'active' | 'needs_reconsent' | 'suspended' | 'removed';

export interface AppChangeInput {
  change: AppChange;
  actor: { kind: 'person' | 'app'; personId: string; role: UserRole; active: boolean };
  firm: { activePartners: number };
  app: {
    id: string;
    kind: AppKind | 'connected' | 'internal';
    removable: boolean;
    /** Entitled (`firms.settings.features`) and registered (`firm_integrations`). */
    entitled: boolean;
    blocked: boolean;
    requiresMissing: string[];
    installedDependents: string[];
    holders: number;
  };
  installation: { status: InstallationStatus };
  request?: { id: string; status: string; requestedBy: string };
  consentHashShown?: string;
  consentHashCurrent: string;
  serviceRole?: 'lawyer' | 'finance' | 'admin';
}

export type AppChangeEffect =
  | 'install' | 'reconsent' | 'request' | 'approve' | 'decline' | 'withdraw' | 'uninstall' | 'grant_disclosure'
  | 'narrow';

export type AppChangeDecision =
  | { ok: true; effect: AppChangeEffect; as: 'partner' | 'solo_lawyer' | 'admin' | 'super_user' }
  | { ok: false; reason: AppRefusal; message: string };

export type AppRefusal =
  | 'app_actor' | 'inactive' | 'identity_required' | 'partner_approval_required'
  | 'role_cannot_install' | 'blocked_by_operator' | 'not_entitled' | 'requires_missing' | 'has_dependents'
  | 'has_holders' | 'not_removable' | 'already_installed' | 'not_installed' | 'request_not_pending'
  | 'not_requester' | 'consent_stale' | 'suspended';

/** The plain words for each refusal, as a person reads them. */
export const REFUSAL_TEXT: Record<AppRefusal, string> = {
  app_actor: 'An app can’t install or remove apps.',
  inactive: 'Your account is not active.',
  identity_required: 'A partner has to approve this in their own name. super_user can’t stand in for one.',
  partner_approval_required: 'A partner has to approve this. Ask a partner to approve it instead.',
  role_cannot_install: 'Your role can’t make this change.',
  blocked_by_operator: 'Whoever runs your Lumilex has blocked this app.',
  not_entitled: 'This app isn’t available to your firm. Ask whoever runs your Lumilex.',
  requires_missing: 'Another app this one needs isn’t installed yet.',
  has_dependents: 'Another installed app needs this one. Remove that first.',
  has_holders: 'People still work in this app. Change their roles first.',
  not_removable: 'This app is part of Lumilex and can’t be removed.',
  already_installed: 'This app is already installed.',
  not_installed: 'This app isn’t installed.',
  request_not_pending: 'This request has already been decided or withdrawn.',
  not_requester: 'Only the person who asked can withdraw this request.',
  consent_stale: 'What this app does changed while you were reading. Read it again before you approve.',
  suspended: 'This app is suspended. It can only be removed; once its maker publishes a fixed version, a partner can install that.',
};

/** The changes that put a firm's data somewhere new: a named person decides them. */
const IDENTITY_CHANGES = new Set<AppChange['kind']>(['install', 'approve', 'reconsent', 'grant_disclosure']);
/** The changes that widen what the app does, so a block refuses them. */
const WIDENING = new Set<AppChange['kind']>(['install', 'request', 'approve', 'reconsent', 'grant_disclosure']);
/** The changes made against the consent document the person read. */
const HASHED = WIDENING;

function refuse(reason: AppRefusal): AppChangeDecision {
  return { ok: false, reason, message: REFUSAL_TEXT[reason] };
}

/**
 * Who may have Lumilex fetch a manifest to check it: the roles that install an
 * app or ask for one (a lawyer installs in a firm with no partner). Nobody
 * else has a reason to send the instance to an outside address.
 */
export function mayFetchManifests(role: UserRole): boolean {
  return role === 'partner' || role === 'admin' || role === 'lawyer' || role === 'super_user';
}

/** Partner, or a lawyer in a firm with no active partner; otherwise why not. */
function identityAs(input: AppChangeInput): 'partner' | 'solo_lawyer' | AppRefusal {
  const { role } = input.actor;
  const solo = input.firm.activePartners === 0;
  if (role === 'partner') return 'partner';
  if (role === 'lawyer' && solo) return 'solo_lawyer';
  if (role === 'super_user') return 'identity_required';
  if (role === 'admin') return 'partner_approval_required';
  return 'role_cannot_install';
}

function stateRefusal(input: AppChangeInput): AppRefusal | null {
  const { change, installation, app, request } = input;
  const status = installation.status;
  const installed = status !== 'none' && status !== 'removed';

  // A suspended installation only leaves: nothing re-grants, widens or reshapes it.
  if (status === 'suspended' && (change.kind === 'reconsent' || change.kind === 'grant_disclosure' || change.kind === 'narrow')) {
    return 'suspended';
  }

  switch (change.kind) {
    case 'install':
    case 'request':
      return installed ? 'already_installed' : null;
    case 'approve':
      if (!request || request.id !== change.requestId || request.status !== 'pending') return 'request_not_pending';
      return installed ? 'already_installed' : null;
    case 'decline':
      return !request || request.id !== change.requestId || request.status !== 'pending' ? 'request_not_pending' : null;
    case 'withdraw':
      if (!request || request.id !== change.requestId || request.status !== 'pending') return 'request_not_pending';
      return request.requestedBy === input.actor.personId ? null : 'not_requester';
    case 'reconsent':
      if (!installed) return 'not_installed';
      if (status === 'needs_reconsent') return null;
      return (app.kind === 'internal' || app.kind === 'connected') && status === 'active' ? null : 'already_installed';
    case 'narrow':
      if (!installed) return 'not_installed';
      return app.kind === 'internal' || app.kind === 'connected' ? null : 'not_removable';
    case 'grant_disclosure':
      return installed ? null : 'not_installed';
    case 'uninstall':
      if (!app.removable) return 'not_removable';
      if (!installed) return 'not_installed';
      if (app.installedDependents.length > 0) return 'has_dependents';
      if (app.holders > 0) return 'has_holders';
      return null;
  }
}

export function decideAppChange(input: AppChangeInput): AppChangeDecision {
  const { change, actor } = input;
  const kind = change.kind;

  // 1. Actor.
  if (actor.kind === 'app') return refuse('app_actor');
  if (!actor.active) return refuse('inactive');

  // 2. Block: refuses widening only. Removing a blocked app is always allowed.
  if (input.app.blocked && WIDENING.has(kind)) return refuse('blocked_by_operator');

  // 3. Entitlement.
  if (!input.app.entitled && WIDENING.has(kind)) return refuse('not_entitled');

  // 4. Requires.
  if ((kind === 'install' || kind === 'request' || kind === 'approve') && input.app.requiresMissing.length > 0) {
    return refuse('requires_missing');
  }

  // 5. State.
  const stateIssue = stateRefusal(input);
  if (stateIssue) return refuse(stateIssue);

  // 6. Role or identity.
  let as: 'partner' | 'solo_lawyer' | 'admin' | 'super_user';
  if (IDENTITY_CHANGES.has(kind) || kind === 'decline') {
    const who = identityAs(input);
    if (who !== 'partner' && who !== 'solo_lawyer') return refuse(who);
    as = who;
  } else if (kind === 'request') {
    if (actor.role === 'admin') as = 'admin';
    else if (actor.role === 'super_user') as = 'super_user';
    else return refuse('role_cannot_install');
  } else if (kind === 'withdraw') {
    // Only the requester reaches here (state); they asked as an admin or super_user.
    as = actor.role === 'super_user' ? 'super_user' : 'admin';
  } else {
    // uninstall, narrow
    const solo = input.firm.activePartners === 0;
    if (actor.role === 'partner') as = 'partner';
    else if (actor.role === 'admin') as = 'admin';
    else if (actor.role === 'super_user') as = 'super_user';
    else if (actor.role === 'lawyer' && solo) as = 'solo_lawyer';
    else return refuse('role_cannot_install');
  }

  // 7. The consent document is still the one the person read.
  if (HASHED.has(kind) && input.consentHashShown !== input.consentHashCurrent) return refuse('consent_stale');

  return { ok: true, effect: kind, as };
}

/** The HTTP status a refusal is answered with. */
export function refusalStatus(reason: AppRefusal): number {
  return reason === 'consent_stale' ? 409 : 403;
}
