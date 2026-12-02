import { NextResponse, type NextRequest } from 'next/server';
import { getSession } from '@/lib/session';
import { runAppChange, targetRequest } from '@/lib/apps/route-change';

/** The requester withdraws their own pending request. */
export async function DELETE(req: NextRequest, { params }: { params: Promise<{ requestId: string }> }) {
  const session = await getSession();
  if (!session?.user?.notionUserId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { requestId } = await params;
  const target = await targetRequest(session, requestId);
  if (!target.ok) return target.response;

  return runAppChange(req, session, target, { kind: 'withdraw', requestId });
}
