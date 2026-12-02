import { NextResponse } from 'next/server';
import { getSession } from '@/lib/session';
import { viewerActions } from '@/lib/apps/route-change';

/** Every switchable app's state in the caller's firm, and what the caller may do to it. */
export async function GET() {
  const session = await getSession();
  if (!session?.user?.notionUserId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const apps = [...(await viewerActions(session))].map(([appId, { facts, actions }]) => ({
    id: appId,
    status: facts.status,
    blocked: facts.rule.blocked,
    pendingRequest: facts.pendingRequest
      ? { id: facts.pendingRequest.id, requestedBy: facts.pendingRequest.requestedBy, requestedAt: facts.pendingRequest.requestedAt }
      : null,
    can: Object.fromEntries(
      Object.entries(actions).map(([k, d]) => [k, d ? (d.ok ? true : d.reason) : null]),
    ),
  }));
  return NextResponse.json({ apps });
}
