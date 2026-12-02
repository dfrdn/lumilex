import { NextResponse, type NextRequest } from 'next/server';
import { getSession } from '@/lib/session';
import { validateBody, webhookEndpointPatchSchema } from '@/lib/validation';
import { deleteEndpoint, getEndpoint } from '@/lib/webhooks/endpoints';
import { updateEndpointFor } from '@/lib/webhooks/manage';
import { auditWebhook, refusedEndpoint, webhookTarget } from '@/lib/webhooks/staff-route';

type Ctx = { params: Promise<{ id: string; endpointId: string }> };

/**
 * Change an endpoint. Switching it off is always allowed; switching it back
 * on, or changing where it sends or what, is checked against what the app
 * was approved for, as when it was made.
 */
export async function PATCH(req: NextRequest, { params }: Ctx) {
  const session = await getSession();
  if (!session?.user?.notionUserId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const validation = await validateBody(req, webhookEndpointPatchSchema);
  if (!validation.success) return validation.response;
  const patch = validation.data;

  const { id, endpointId } = await params;
  const narrows = patch.url === undefined && patch.events === undefined && patch.active !== true;
  const t = await webhookTarget(session, id, narrows ? 'remove' : 'change');
  if (!t.installation) return t.response;
  const endpoint = await getEndpoint(session.firmId, t.installation.id, endpointId);
  if (!endpoint) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const updated = await updateEndpointFor(session.firmId, t.installation, endpoint, patch);
  if (!updated.ok) return refusedEndpoint(updated.problems);
  auditWebhook(req, session, t.installation, endpoint.id, patch.active === false ? 'switched_off' : patch.active === true ? 'switched_on' : 'updated', patch);
  return NextResponse.json({ endpoint: updated.value });
}

/** Remove an endpoint, and its delivery log with it. */
export async function DELETE(req: NextRequest, { params }: Ctx) {
  const session = await getSession();
  if (!session?.user?.notionUserId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const { id, endpointId } = await params;
  const t = await webhookTarget(session, id, 'remove');
  if (!t.installation) return t.response;
  if (!(await deleteEndpoint(session.firmId, t.installation.id, endpointId))) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }
  auditWebhook(req, session, t.installation, endpointId, 'deleted');
  return NextResponse.json({ ok: true });
}
