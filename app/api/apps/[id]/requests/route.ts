import { NextResponse, type NextRequest } from 'next/server';
import { getSession } from '@/lib/session';
import { validateBody, appRequestSchema } from '@/lib/validation';
import { runAppChange, targetApp } from '@/lib/apps/route-change';

/** An admin asks a partner to install an app. */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session?.user?.notionUserId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const validation = await validateBody(req, appRequestSchema);
  if (!validation.success) return validation.response;

  const { id } = await params;
  const target = await targetApp(session, id);
  if (!target.ok) return target.response;

  const res = await runAppChange(req, session, target, { kind: 'request' }, {
    consentHash: validation.data.consentHash,
    note: validation.data.note?.trim() ?? '',
  });
  return res.status === 200 ? NextResponse.json(await res.json(), { status: 201 }) : res;
}
