import { NextResponse, type NextRequest } from 'next/server';
import { getSession } from '@/lib/session';
import { validateBody, webhookEndpointCreateSchema } from '@/lib/validation';
import { refuseInDemo } from '@/lib/demo/guard';
import { listEndpoints } from '@/lib/webhooks/endpoints';
import { createEndpointFor } from '@/lib/webhooks/manage';
import { auditWebhook, refusedEndpoint, webhookTarget } from '@/lib/webhooks/staff-route';

/** One of the firm's own apps' webhook endpoints. Never their secrets. */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session?.user?.notionUserId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const { id } = await params;
  const t = await webhookTarget(session, id, 'list');
  if (!t.installation) return t.response;
  return NextResponse.json({ endpoints: await listEndpoints(session.firmId, t.installation.id) }, { headers: { 'Cache-Control': 'no-store' } });
}

/**
 * Add an endpoint. Its host must be one a partner approved for the app and its
 * events ones approved for it; anything more is a change to the app's consent,
 * made on its page. The secret is in this response once.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session?.user?.notionUserId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  // A webhook sends the firm's events to a server outside it; the demo sends none.
  const refused = await refuseInDemo(session.firmId, 'Webhooks');
  if (refused) return refused;

  const validation = await validateBody(req, webhookEndpointCreateSchema);
  if (!validation.success) return validation.response;

  const { id } = await params;
  const t = await webhookTarget(session, id, 'create');
  if (!t.installation) return t.response;

  const made = await createEndpointFor(session.firmId, t.installation, validation.data, session.user.notionUserId);
  if (!made.ok) return refusedEndpoint(made.problems);
  auditWebhook(req, session, t.installation, made.value.endpoint.id, 'created', { url: made.value.endpoint.url, events: made.value.endpoint.events });
  return NextResponse.json(
    { endpoint: made.value.endpoint, secret: made.value.secret },
    { status: 201, headers: { 'Cache-Control': 'no-store' } },
  );
}
