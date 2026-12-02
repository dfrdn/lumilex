import { NextResponse, type NextRequest } from 'next/server';
import { getSession } from '@/lib/session';
import { getSupabaseServerAuthClient } from '@/lib/supabase-server';
import { getEndpoint, listDeliveries } from '@/lib/webhooks/endpoints';
import { visibleDeliveries } from '@/lib/webhooks/visibility';
import { webhookTarget } from '@/lib/webhooks/staff-route';

const PAGE = 25;

/**
 * An endpoint's delivery log, newest first; `?before=` the `next` this
 * answered for the next page. Narrowed to test pings and events about records
 * this person can read under their own RLS, so the log tells no one that a
 * record they cannot open exists.
 */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string; endpointId: string }> }) {
  const session = await getSession();
  if (!session?.user?.notionUserId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const { id, endpointId } = await params;
  const t = await webhookTarget(session, id, 'list');
  if (!t.installation) return t.response;
  const endpoint = await getEndpoint(session.firmId, t.installation.id, endpointId);
  if (!endpoint) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const before = req.nextUrl.searchParams.get('before');
  if (before !== null && !/^\d{1,18}$/.test(before)) return NextResponse.json({ error: 'Validation failed' }, { status: 400 });
  const rows = await listDeliveries(session.firmId, endpoint.id, { limit: PAGE + 1, before: before ? Number(before) : null });
  const more = rows.length > PAGE;
  const kept = rows.slice(0, PAGE);
  const shown = await visibleDeliveries(await getSupabaseServerAuthClient(), kept, null);
  return NextResponse.json(
    { deliveries: shown, more, next: more && kept.length > 0 ? kept[kept.length - 1].eventRowId : null },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
