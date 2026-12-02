import { NextResponse, type NextRequest } from 'next/server';
import { getSession } from '@/lib/session';
import { validateBody, appConsentSchema } from '@/lib/validation';
import { runAppChange, targetRequest } from '@/lib/apps/route-change';

/** A partner (or a solo lawyer) approves an admin's request, which installs the app. */
export async function POST(req: NextRequest, { params }: { params: Promise<{ requestId: string }> }) {
  const session = await getSession();
  if (!session?.user?.notionUserId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const validation = await validateBody(req, appConsentSchema);
  if (!validation.success) return validation.response;

  const { requestId } = await params;
  const target = await targetRequest(session, requestId);
  if (!target.ok) return target.response;

  return runAppChange(req, session, target, { kind: 'approve', requestId }, {
    consentHash: validation.data.consentHash,
  });
}
