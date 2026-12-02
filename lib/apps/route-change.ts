import { NextResponse } from 'next/server';
import type { Session } from '@/lib/session';
import { refuseInDemo } from '@/lib/demo/guard';
import { isAiFeatureKey } from '@/lib/firm/feature-shape';
import { getClientIP } from '@/lib/audit';
import { appById, disclosureGate } from './registry';
import { isSwitchable } from './install-unit';
import { decideAppChange, refusalStatus, type AppChange, type AppChangeDecision } from './install-rule';
import { changeInput, loadAppChangeFacts, loadRequest, resolveAppStates, type AppFacts, type AppRequestRow } from './state';
import { applyAppChange, AppChangeConflict } from './apply';
import { isInternalAppId } from './internal';
import { isConnectedAppId } from './connected-manifest';
import { CATALOG_CHANGE_TEXT, catalogChangeRefusal } from './catalog-gate';

/*
 * The shared body of every /api/apps change route. Each route establishes the
 * session itself and validates its own body; this resolves the app (a request
 * id resolves to its app, inside the caller's firm only), asks the install
 * rule, and hands a yes to apply_app_change. Refusals carry the rule's reason.
 */

const WIDENING = new Set<AppChange['kind']>(['install', 'request', 'approve', 'reconsent', 'grant_disclosure']);

/** What the demo refuses about a firm's own app: it writes auth.users, which the nightly reset cannot put back. */
const INTERNAL_DEMO_REFUSAL = 'API access';
/** And about an app from outside: that too, and the firm's data leaving for its maker. */
export const CONNECTED_DEMO_REFUSAL = 'Connecting outside apps';

/**
 * The public demo resets nightly; it can't take back data sent out, or
 * platform AI spend. Installing grants only the install-gated disclosures, so
 * a practice area whose one disclosure waits on its own grant (client reports)
 * installs on the demo; granting that disclosure does not.
 */
function disclosesOrSpends(facts: AppFacts, change: AppChange): boolean {
  if (change.kind === 'grant_disclosure') return true;
  return facts.document.disclosures.some((d) => disclosureGate(d) === 'install') || (facts.feature !== null && isAiFeatureKey(facts.feature));
}

export type ChangeTarget =
  | { ok: true; facts: AppFacts; request: AppRequestRow | null }
  | { ok: false; response: NextResponse };

const notFound = (error = 'Not found') => ({ ok: false as const, response: NextResponse.json({ error }, { status: 404 }) });

/** The app a route names, or 404 before anything is read for an id the registry doesn't know. */
export async function targetApp(session: Session, appId: string): Promise<ChangeTarget> {
  if (isInternalAppId(appId) || isConnectedAppId(appId)) {
    const facts = await loadAppChangeFacts(session.firmId, appId);
    return facts ? { ok: true, facts, request: null } : notFound();
  }
  const app = appById(appId);
  if (!app) return notFound();
  if (!isSwitchable(app)) return notFound('app_not_switchable');
  const facts = await loadAppChangeFacts(session.firmId, appId);
  return facts ? { ok: true, facts, request: null } : notFound();
}

/** The request a route names, read in the caller's firm only: another firm's id is a 404. */
export async function targetRequest(session: Session, requestId: string): Promise<ChangeTarget> {
  const request = await loadRequest(session.firmId, requestId);
  if (!request) return notFound();
  const target = await targetApp(session, request.appId);
  return target.ok ? { ...target, request } : target;
}

export async function runAppChange(
  req: Request,
  session: Session,
  target: Extract<ChangeTarget, { ok: true }>,
  change: AppChange,
  opts: { consentHash?: string; note?: string; disclosureId?: string; status?: number } = {},
): Promise<NextResponse> {
  const { facts, request } = target;

  if (WIDENING.has(change.kind) && (facts.internal || facts.connected || disclosesOrSpends(facts, change))) {
    const refused = await refuseInDemo(
      session.firmId,
      facts.connected ? CONNECTED_DEMO_REFUSAL : facts.internal ? INTERNAL_DEMO_REFUSAL : 'Installing an app that sends data outside the firm',
    );
    if (refused) return refused;
  }

  const disclosure = opts.disclosureId ? facts.document.disclosures.find((d) => d.id === opts.disclosureId) : undefined;
  if (opts.disclosureId && (!disclosure || disclosure.gate !== 'call')) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }

  const decision = decideAppChange(changeInput(facts, session, change, opts.consentHash, request));
  if (!decision.ok) {
    return NextResponse.json(
      { error: decision.reason, message: decision.message },
      { status: refusalStatus(decision.reason) },
    );
  }
  const catalogRefused = await catalogChangeRefusal(facts, change);
  if (catalogRefused) {
    return NextResponse.json({ error: catalogRefused, message: CATALOG_CHANGE_TEXT[catalogRefused] }, { status: 403 });
  }

  try {
    const id = await applyAppChange({
      session, facts, decision, request, note: opts.note, disclosure, ip: getClientIP(req),
    });
    return NextResponse.json({ ok: true, id, effect: decision.effect }, { status: opts.status ?? 200 });
  } catch (err) {
    if (err instanceof AppChangeConflict) {
      return NextResponse.json(
        { error: err.code, message: err.message },
        { status: err.code === 'has_holders' ? refusalStatus('has_holders') : 409 },
      );
    }
    throw err;
  }
}

export interface ViewerAppActions {
  install: AppChangeDecision;
  request: AppChangeDecision;
  reconsent: AppChangeDecision;
  uninstall: AppChangeDecision;
  approve: AppChangeDecision | null;
  decline: AppChangeDecision | null;
  withdraw: AppChangeDecision | null;
}

/** What the install rule would let this person do to each switchable app now: the buttons to show. */
export async function viewerActions(session: Session): Promise<Map<string, { facts: AppFacts; actions: ViewerAppActions }>> {
  const states = await resolveAppStates(session.firmId);
  const out = new Map<string, { facts: AppFacts; actions: ViewerAppActions }>();
  for (const [appId, facts] of states) {
    const ask = (change: AppChange) =>
      decideAppChange(changeInput(facts, session, change, facts.consentHash, facts.pendingRequest));
    const pending = facts.pendingRequest;
    out.set(appId, {
      facts,
      actions: {
        install: ask({ kind: 'install' }),
        request: ask({ kind: 'request' }),
        reconsent: ask({ kind: 'reconsent' }),
        uninstall: ask({ kind: 'uninstall' }),
        approve: pending ? ask({ kind: 'approve', requestId: pending.id }) : null,
        decline: pending ? ask({ kind: 'decline', requestId: pending.id }) : null,
        withdraw: pending ? ask({ kind: 'withdraw', requestId: pending.id }) : null,
      },
    });
  }
  return out;
}
