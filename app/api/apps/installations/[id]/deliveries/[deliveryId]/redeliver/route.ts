import { NextResponse, type NextRequest } from 'next/server';
import { getSession } from '@/lib/session';
import { getSupabaseServerAuthClient } from '@/lib/supabase-server';
import { getDelivery, redeliver } from '@/lib/webhooks/endpoints';
import { visibleDeliveries } from '@/lib/webhooks/visibility';
import { auditWebhook, webhookTarget } from '@/lib/webhooks/staff-route';

/** Queue a delivery again, from its first attempt, with the same webhook-id so the receiver can dedupe it. */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string; deliveryId: string }> }) {
  const session = await getSession();
  if (!session?.user?.notionUserId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const { id, deliveryId } = await params;
  const t = await webhookTarget(session, id, 'change');
  if (!t.installation) return t.response;
  const delivery = await getDelivery(session.firmId, t.installation.id, deliveryId);
  if (!delivery || (await visibleDeliveries(await getSupabaseServerAuthClient(), [delivery], null)).length === 0) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }
  const queued = await redeliver(session.firmId, delivery.id);
  if (!queued) return NextResponse.json({ error: 'busy', message: 'It is being sent right now.' }, { status: 409 });
  auditWebhook(req, session, t.installation, delivery.endpointId, 'redelivered', { delivery: delivery.id });
  return NextResponse.json({ delivery: queued });
}
