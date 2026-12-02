import { NextResponse, type NextRequest } from 'next/server';
import { getSession } from '@/lib/session';
import { validateBody, internalAppCreateSchema } from '@/lib/validation';
import { refuseInDemo } from '@/lib/demo/guard';
import { checkInternalSpec } from '@/lib/apps/internal';
import { installOrRequest, newInternalFacts } from '@/lib/apps/internal-route';
import { runAppChange } from '@/lib/apps/route-change';

/**
 * Create one of the firm's own apps (docs/rfcs/0001-implementation-spec.md,
 * D4). A partner, or a lawyer in a firm with no active partner, installs it
 * after reading its consent; an admin's becomes a request a partner decides.
 * The app's id is minted here, never taken from the body.
 */
export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session?.user?.notionUserId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  // Its service account is an auth user, which the demo's nightly reset cannot take back.
  const refused = await refuseInDemo(session.firmId, 'API access');
  if (refused) return refused;

  const validation = await validateBody(req, internalAppCreateSchema);
  if (!validation.success) return validation.response;
  const { consentHash, note, ...input } = validation.data;

  const checked = checkInternalSpec(input);
  if (!checked.ok) {
    return NextResponse.json({ error: 'Validation failed', details: checked.problems }, { status: 400 });
  }

  const facts = await newInternalFacts(session.firmId, checked.spec);
  const change = installOrRequest(facts, session, consentHash);
  const res = await runAppChange(req, session, { ok: true, facts, request: null }, change, {
    consentHash,
    note: note?.trim() ?? '',
    status: 201,
  });
  if (res.status !== 201) return res;
  const body = await res.json();
  return NextResponse.json({ ...body, appId: facts.app.id }, { status: 201 });
}
