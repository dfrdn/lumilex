import { randomUUID } from 'node:crypto';
import type { Session } from '@/lib/session';
import { consentHash } from './consent-hash';
import { decideAppChange, type AppChange } from './install-rule';
import { internalConsentDocument, internalManifest, type InternalAppSpec } from './internal';
import { changeInput, loadAppChangeFacts, resolveAppStates, type AppFacts } from './state';

/*
 * The facts the change routes need for an internal app that does not exist
 * yet, or as it would stand after a change. The install rule and
 * apply_app_change then treat it like any other app.
 */

/** A new internal app's facts, under a freshly minted id. */
export async function newInternalFacts(firmId: string, spec: InternalAppSpec): Promise<AppFacts> {
  const appId = `internal.${randomUUID()}`;
  const states = await resolveAppStates(firmId);
  const api = states.get('developer-api');
  const document = internalConsentDocument(spec);
  const app = internalManifest(appId, spec);
  const apiReady = api?.status === 'active' && api.rule.entitled && !api.rule.blocked;
  return {
    app,
    unit: [app],
    feature: null,
    internal: { spec },
    connected: null,
    document,
    consentHash: consentHash(document),
    firm: api?.firm ?? { activePartners: 0 },
    rule: {
      id: appId,
      kind: 'internal',
      removable: true,
      entitled: api?.rule.entitled ?? false,
      blocked: api?.rule.blocked ?? false,
      requiresMissing: apiReady ? [] : ['developer-api'],
      installedDependents: [],
      holders: 0,
    },
    status: 'none',
    installations: [],
    pendingRequest: null,
    blockReason: api?.blockReason ?? null,
  };
}

/**
 * Install when this person may approve it; otherwise ask a partner, when they
 * may ask. The install rule decides both; this only picks which to ask it.
 */
export function installOrRequest(facts: AppFacts, session: Session, hash: string): AppChange {
  const install = decideAppChange(changeInput(facts, session, { kind: 'install' }, hash));
  if (!install.ok && (install.reason === 'partner_approval_required' || install.reason === 'identity_required')) {
    const request = decideAppChange(changeInput(facts, session, { kind: 'request' }, hash));
    if (request.ok) return { kind: 'request' };
  }
  return { kind: 'install' };
}

/** An installed internal app's facts, as they would stand with `spec` instead. */
export function withSpec(facts: AppFacts, spec: InternalAppSpec): AppFacts {
  const document = internalConsentDocument(spec);
  const app = internalManifest(facts.app.id, spec);
  return { ...facts, app, unit: [app], internal: { spec }, document, consentHash: consentHash(document) };
}

/** The internal app an installation id names, in this firm only. */
export async function internalFactsForInstallation(firmId: string, appId: string): Promise<AppFacts | null> {
  const facts = await loadAppChangeFacts(firmId, appId);
  return facts?.internal ? facts : null;
}
