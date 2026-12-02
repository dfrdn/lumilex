import { NextResponse, type NextRequest } from 'next/server';
import { getSession } from '@/lib/session';
import { getClientIP, logAudit } from '@/lib/audit';
import { getServiceDbForFirm } from '@/lib/tenancy/service-db';
import { findOwnGrant, recordUserConsent, revokeDelegate } from '@/lib/apps/delegates';

/**
 * A person's own grant to a connected app (docs/rfcs/0001-implementation-spec.md,
 * G3 and G6): GET says whether they have one, DELETE ends it — its tokens
 * revoked and the account that acted as them switched off at once. Anyone may
 * end their own grant; nobody may end another person's here (removing the app
 * ends everyone's). Allowed in the demo: it only narrows.
 */

async function installationOf(firmId: string, id: string): Promise<{ id: string; appId: string } | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const { data } = await getServiceDbForFirm(firmId)
    .from('app_installations')
    .select('id, app_id, kind')
    .eq('id', id)
    .neq('status', 'removed')
    .maybeSingle();
  return data && data.kind === 'connected' ? { id: data.id as string, appId: data.app_id as string } : null;
}

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session?.user?.notionUserId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const installation = await installationOf(session.firmId, (await params).id);
  if (!installation) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const delegate = await findOwnGrant(session.firmId, installation.id, session.user.notionUserId);
  return NextResponse.json({ granted: !!delegate, since: delegate?.createdAt ?? null }, { headers: { 'Cache-Control': 'no-store' } });
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session?.user?.notionUserId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const installation = await installationOf(session.firmId, (await params).id);
  if (!installation) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const person = { personId: session.user.notionUserId, name: session.user.name, role: session.user.role };
  const ended = await revokeDelegate(session.firmId, installation.id, person.personId, 'Revoked by the person who granted it.');
  if (!ended) return NextResponse.json({ ok: true, revoked: false });

  await recordUserConsent({
    firmId: session.firmId, appId: installation.appId, installationId: installation.id, action: 'user_revoke', person, ip: getClientIP(req),
  });
  logAudit({
    firmId: session.firmId,
    entityType: 'UserGrant',
    entityId: installation.appId,
    action: 'revoked',
    performedBy: person.personId,
    performedByName: person.name,
    ipAddress: getClientIP(req),
  });
  return NextResponse.json({ ok: true, revoked: true });
}
