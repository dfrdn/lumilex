import { NextResponse, type NextRequest } from 'next/server';
import { getSession } from '@/lib/session';
import { validateBody, appConsentSchema } from '@/lib/validation';
import { runAppChange, targetApp } from '@/lib/apps/route-change';

/** A partner grants one optional, call-gated disclosure of an installed app. */
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string; disclosureId: string }> },
) {
  const session = await getSession();
  if (!session?.user?.notionUserId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const validation = await validateBody(req, appConsentSchema);
  if (!validation.success) return validation.response;

  const { id, disclosureId } = await params;
  const target = await targetApp(session, id);
  if (!target.ok) return target.response;

  return runAppChange(req, session, target, { kind: 'grant_disclosure', disclosureId }, {
    consentHash: validation.data.consentHash,
    disclosureId,
  });
}
