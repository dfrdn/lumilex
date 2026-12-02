import { NextResponse, type NextRequest } from 'next/server';
import { getSession } from '@/lib/session';
import { validateBody, webhookRotateSchema } from '@/lib/validation';
import { rotateSecret } from '@/lib/webhooks/endpoints';
import { auditWebhook, webhookTarget } from '@/lib/webhooks/staff-route';

/** A new signing secret, in this response once. The old one signs beside it for a day unless `overlap` is false. */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string; endpointId: string }> }) {
  const session = await getSession();
  if (!session?.user?.notionUserId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const validation = await validateBody(req, webhookRotateSchema);
  if (!validation.success) return validation.response;
  const { id, endpointId } = await params;
  const t = await webhookTarget(session, id, 'change');
  if (!t.installation) return t.response;
  const rotated = await rotateSecret(session.firmId, t.installation.id, endpointId, validation.data.overlap);
  if (!rotated) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  auditWebhook(req, session, t.installation, endpointId, 'secret_rotated', { overlap: validation.data.overlap });
  return NextResponse.json({ secret: rotated.secret, previousUntil: rotated.previousUntil }, { headers: { 'Cache-Control': 'no-store' } });
}
