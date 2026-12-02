import { NextResponse, type NextRequest } from 'next/server';
import { getSession } from '@/lib/session';
import { getEndpoint } from '@/lib/webhooks/endpoints';
import { sendTestPing } from '@/lib/webhooks/manage';
import { auditWebhook, refusedEndpoint, webhookTarget } from '@/lib/webhooks/staff-route';

/** Send a ping to the endpoint now, through the same path as every delivery, and say how it went. */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string; endpointId: string }> }) {
  const session = await getSession();
  if (!session?.user?.notionUserId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const { id, endpointId } = await params;
  const t = await webhookTarget(session, id, 'change');
  if (!t.installation) return t.response;
  const endpoint = await getEndpoint(session.firmId, t.installation.id, endpointId);
  if (!endpoint) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const sent = await sendTestPing(session.firmId, t.installation, endpoint);
  if (!sent.ok) return refusedEndpoint(sent.problems);
  auditWebhook(req, session, t.installation, endpoint.id, 'test_sent', { delivery: sent.value.id, status: sent.value.status });
  return NextResponse.json({ delivery: sent.value });
}
