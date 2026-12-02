import { NextResponse, type NextRequest } from 'next/server';
import { getSession } from '@/lib/session';
import { getClientIP, logAudit } from '@/lib/audit';
import { decideKeyChange } from '@/lib/api/keys-rule';
import { loadKeyInstallation, revokeKey } from '@/lib/api/keys';
import { activePartnerCount } from '@/lib/apps/partners';

/** Revoke a key now. Allowed on the demo too: it only ever narrows. */
export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string; keyId: string }> }) {
  const session = await getSession();
  if (!session?.user?.notionUserId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { id, keyId } = await params;
  const installation = await loadKeyInstallation(session.firmId, id);
  if (!installation) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const decision = decideKeyChange({
    action: 'revoke',
    actor: { role: session.user.role, active: true },
    firm: { activePartners: await activePartnerCount(session.firmId) },
    installation,
  });
  if (!decision.ok) return NextResponse.json({ error: decision.reason, message: decision.message }, { status: 403 });

  const key = await revokeKey(session.firmId, installation.id, keyId, session.user.notionUserId);
  if (!key) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  logAudit({
    firmId: session.firmId,
    entityType: 'ApiKey',
    entityId: key.id,
    entityName: key.name ?? undefined,
    action: 'revoked',
    newValue: JSON.stringify({ app: installation.appId, prefix: key.prefix }),
    performedBy: session.user.notionUserId,
    performedByName: session.user.name,
    ipAddress: getClientIP(req),
  });
  return NextResponse.json({ key });
}
