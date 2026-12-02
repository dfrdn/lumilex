import { NextResponse, type NextRequest } from 'next/server';
import { getSession } from '@/lib/session';
import { validateBody, internalAppPatchSchema } from '@/lib/validation';
import { checkInternalSpec } from '@/lib/apps/internal';
import { diffConsent } from '@/lib/apps/consent';
import { internalFactsForInstallation, withSpec } from '@/lib/apps/internal-route';
import { runAppChange } from '@/lib/apps/route-change';
import { loadKeyInstallation } from '@/lib/api/keys';

/**
 * Change what an internal app may do. Anything added — a scope, a webhook
 * host, an event — is a new consent, decided like an install, against the
 * hash of the document showing the change. Anything only taken away is a
 * narrowing, which a partner, an admin or a solo lawyer may make without one.
 */
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session?.user?.notionUserId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const validation = await validateBody(req, internalAppPatchSchema);
  if (!validation.success) return validation.response;

  const { id } = await params;
  const installation = await loadKeyInstallation(session.firmId, id);
  if (!installation || installation.kind !== 'internal') return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const facts = await internalFactsForInstallation(session.firmId, installation.appId);
  if (!facts?.internal) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const { consentHash, ...changes } = validation.data;
  const checked = checkInternalSpec({ ...facts.internal.spec, ...Object.fromEntries(Object.entries(changes).filter(([, v]) => v !== undefined)) });
  if (!checked.ok) {
    return NextResponse.json({ error: 'Validation failed', details: checked.problems }, { status: 400 });
  }

  const next = withSpec(facts, checked.spec);
  const diff = diffConsent(facts.document, next.document);
  const shrinks = diff.removedScopes.length > 0
    || facts.internal.spec.webhookHosts.some((h) => !checked.spec.webhookHosts.includes(h))
    || facts.internal.spec.eventTypes.some((e) => !checked.spec.eventTypes.includes(e));
  const grows = diff.widens
    || checked.spec.webhookHosts.some((h) => !facts.internal!.spec.webhookHosts.includes(h))
    || checked.spec.eventTypes.some((e) => !facts.internal!.spec.eventTypes.includes(e));
  if (!grows && !shrinks) return NextResponse.json({ ok: true, effect: 'unchanged', id: installation.id });

  return runAppChange(req, session, { ok: true, facts: next, request: null }, grows ? { kind: 'reconsent' } : { kind: 'narrow' }, {
    consentHash,
  });
}
