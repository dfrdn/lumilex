import type { Session } from '@/lib/session';
import { getServiceDbForFirm } from '@/lib/tenancy/service-db';
import { logAudit } from '@/lib/audit';
import { createNotificationsBatch } from '@/lib/notifications';
import type { Disclosure } from './manifest';
import { grantOnConsent, grantWithDisclosure, type InstallationGrant } from './consent';
import { REFUSAL_TEXT, type AppChangeDecision, type AppChangeEffect } from './install-rule';
import type { AppFacts, AppRequestRow } from './state';
import { afterInternalChange, internalInstallFields } from './internal-apply';
import { afterConnectedChange, connectedInstallFields } from './connected-apply';
import { teardownInstallation } from './teardown';

/*
 * The write half of an app change, after `decideAppChange` said yes. One call
 * to apply_app_change (the only writer of `firm_integrations.enabled`), then
 * the audit row and the notifications, neither of which may hold up the
 * answer.
 */

/** The database refused a decision that was right when it was made. */
export class AppChangeConflict extends Error {
  readonly code: 'state_changed' | 'not_registered' | 'has_holders';
  constructor(code: 'state_changed' | 'not_registered' | 'has_holders', message: string) {
    super(message);
    this.name = 'AppChangeConflict';
    this.code = code;
  }
}

const AUDIT_ACTION: Record<AppChangeEffect, string> = {
  install: 'installed',
  request: 'requested',
  approve: 'approved',
  decline: 'declined',
  withdraw: 'withdrawn',
  reconsent: 'reconsented',
  grant_disclosure: 'disclosure_granted',
  uninstall: 'uninstalled',
  narrow: 'narrowed',
};

/**
 * What the database expects the installation and request to be when it acts.
 * A change to an internal app's grant is computed from the grant read, so the
 * database also checks the row still holds it: two people narrowing at once
 * must not have the second write back what the first took away.
 */
function expected(effect: AppChangeEffect, facts: AppFacts): Record<string, unknown> {
  const row = facts.installations[0];
  if (facts.connected && row && (effect === 'reconsent' || effect === 'narrow')) {
    return {
      installation: row.status,
      grant: { granted_scopes: row.grantedScopes, manifest_sha256: row.connected?.manifestSha256 ?? null },
    };
  }
  if (facts.internal && row && (effect === 'reconsent' || effect === 'narrow')) {
    return {
      installation: row.status,
      grant: { granted_scopes: row.grantedScopes, webhook_hosts: row.webhookHosts, event_types: row.eventTypes },
    };
  }
  switch (effect) {
    case 'install':
    case 'request':
      return { installation: 'none' };
    case 'approve':
      return { installation: 'none', request: 'pending' };
    case 'decline':
    case 'withdraw':
      return { request: 'pending' };
    default:
      return { installation: facts.installations[0]?.status ?? 'active' };
  }
}

/** Only a decision on a request names one; every other change supersedes whatever is pending. */
const ON_A_REQUEST = new Set<AppChangeEffect>(['approve', 'decline', 'withdraw']);

function previousGrant(facts: AppFacts): InstallationGrant | null {
  const row = facts.installations[0];
  return row ? { origin: row.origin, grantedDisclosures: row.grantedDisclosures } : null;
}

export interface ApplyAppChangeInput {
  session: Session;
  facts: AppFacts;
  decision: Extract<AppChangeDecision, { ok: true }>;
  request?: AppRequestRow | null;
  /** The request's note, or the reason for a decline. */
  note?: string;
  /** For `grant_disclosure`. */
  disclosure?: Disclosure;
  ip?: string;
}

/** Apply a decided change. Returns the installation id, or the request id for request, decline and withdraw. */
export async function applyAppChange(input: ApplyAppChangeInput): Promise<string> {
  const { session, facts, decision, note, disclosure, ip } = input;
  const effect = decision.effect;
  const request = ON_A_REQUEST.has(effect) ? input.request ?? null : null;
  const firmId = session.firmId;
  const actorId = session.user.notionUserId;
  const disclosures = facts.document.disclosures;

  let granted: Disclosure[] | null = null;
  if (effect === 'install' || effect === 'approve' || effect === 'reconsent') {
    granted = grantOnConsent(disclosures, effect === 'reconsent' ? previousGrant(facts) : null);
  } else if (effect === 'grant_disclosure') {
    const previous = previousGrant(facts);
    if (!previous || !disclosure) throw new AppChangeConflict('state_changed', 'The app is no longer installed.');
    granted = grantWithDisclosure(disclosures, previous, disclosure);
  }

  if (effect === 'narrow') granted = facts.document.disclosures;

  // An app with access of its own loses all of it before its row says it is gone.
  const live = facts.installations[0];
  if (effect === 'uninstall' && (facts.internal || facts.connected) && live) {
    await teardownInstallation(firmId, live.id, actorId, 'The app was removed.');
  }

  const kind = facts.connected ? 'connected' : facts.internal ? 'internal' : 'builtin';
  const { data, error } = await getServiceDbForFirm(firmId).rpc('apply_app_change', {
    p_firm_id: firmId,
    p_effect: effect,
    p_app_ids: facts.unit.map((a) => a.id),
    p_feature: facts.feature,
    p_expected: expected(effect, facts),
    p_install: {
      kind,
      origin: 'consent',
      app_version: kind,
      granted_disclosures: granted,
      installed_by: actorId,
      requested_by: effect === 'approve' ? request?.requestedBy ?? null : null,
      removed_by: actorId,
      ...(facts.internal ? internalInstallFields(effect, facts.internal.spec) : {}),
      ...(facts.connected ? connectedInstallFields(effect, facts) : {}),
    },
    p_consent: {
      action: effect,
      actor_type: 'human',
      actor_id: actorId,
      actor_name: session.user.name,
      actor_role: session.user.role,
      consent_hash: effect === 'uninstall' || effect === 'decline' || effect === 'withdraw' ? '' : facts.consentHash,
      consent: effect === 'decline' || effect === 'withdraw' ? {} : facts.document,
      ip_address: ip ?? null,
      note: note ?? '',
    },
    p_request_id: request?.id ?? null,
  });

  if (error) {
    // Someone took a role inside the app after the page counted them.
    if (error.code === 'PT409' && error.hint === 'has_holders') {
      throw new AppChangeConflict('has_holders', REFUSAL_TEXT.has_holders);
    }
    if (error.code === 'PT409' || error.code === '23505') {
      throw new AppChangeConflict('state_changed', 'Someone changed this app while you were deciding. Reload and try again.');
    }
    if (error.code === 'P0002') {
      throw new AppChangeConflict('not_registered', 'This app isn’t set up for your firm yet. Ask whoever runs your Lumilex.');
    }
    throw new Error(`apply_app_change failed: ${error.message}`);
  }

  if (facts.internal) await afterInternalChange({ firmId, effect, installationId: data as string, facts, actorId });
  if (facts.connected) await afterConnectedChange({ firmId, effect, installationId: data as string, facts, actorId });

  logAudit({
    firmId,
    entityType: 'App',
    entityId: facts.app.id,
    entityName: facts.unit.map((a) => a.name).join(', '),
    action: AUDIT_ACTION[effect],
    newValue: JSON.stringify({
      disclosures: (granted ?? disclosures).map((d) => d.id),
      hash: facts.consentHash,
      as: decision.as,
    }),
    performedBy: actorId,
    performedByName: session.user.name,
    ipAddress: ip,
  });

  await notify({ ...input, request });
  return data as string;
}

async function notify({ session, facts, decision, request }: ApplyAppChangeInput): Promise<void> {
  const effect = decision.effect;
  const firmId = session.firmId;
  const actorId = session.user.notionUserId;
  const solo = facts.firm.activePartners === 0;
  const name = facts.app.name;

  const recipients = new Map<string, { title: string; body?: string; href: string }>();
  const add = (ids: string[], title: string, href: string, body?: string) => {
    for (const id of ids) if (id !== actorId && !recipients.has(id)) recipients.set(id, { title, href, body });
  };

  const team = async (roles: string[]) => {
    const { data } = await getServiceDbForFirm(firmId)
      .from('team')
      .select('person_id')
      .eq('active', true)
      .in('role', roles);
    return ((data ?? []) as { person_id: string }[]).map((r) => r.person_id);
  };

  if (effect === 'request') {
    add(await team(solo ? ['lawyer'] : ['partner']), `${session.user.name} asks to install ${name}`, '/dashboard/apps/requests');
  }
  if ((effect === 'approve' || effect === 'decline') && request) {
    add(
      [request.requestedBy],
      effect === 'approve' ? `${name} was approved and installed` : `Your request to install ${name} was declined`,
      `/dashboard/apps/${facts.app.id}`,
    );
  }
  if (solo && (effect === 'install' || effect === 'approve' || effect === 'reconsent' || effect === 'grant_disclosure')) {
    add(
      await team(['lawyer', 'admin']),
      `${session.user.name} approved ${name} for the firm`,
      `/dashboard/apps/${facts.app.id}`,
      'Your firm has no active partner, so any lawyer may approve apps. Every approval is recorded.',
    );
  }

  if (recipients.size === 0) return;
  await createNotificationsBatch(
    [...recipients].map(([person_id, n]) => ({
      person_id, type: 'app_change' as const, title: n.title, body: n.body, href: n.href, entity_id: facts.app.id,
    })),
    firmId,
  );
}
