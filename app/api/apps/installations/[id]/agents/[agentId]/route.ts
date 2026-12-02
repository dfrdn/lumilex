import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { getSession } from '@/lib/session';
import { getClientIP, logAudit } from '@/lib/audit';
import { validateBody } from '@/lib/validation';
import { getServiceDbForFirm } from '@/lib/tenancy/service-db';
import { activePartnerCount } from '@/lib/apps/partners';
import { AUTONOMY_LABELS, maySwitchAgents, parseAppAgentId } from '@/lib/agents/autonomy';
import { setInstallationAgentAutonomy } from '@/lib/agents/app-agents';

const switchSchema = z.object({ autonomy: z.enum(['read_only', 'propose', 'disabled']) }).strict();

/**
 * PATCH /api/apps/installations/[id]/agents/[agentId] — `{ autonomy }`: what
 * one of an installed app's agents may do in this firm. `propose` lets it file
 * suggestions; `read_only` pauses it; `disabled` is the kill switch. There is
 * no tier above `propose`, by the table's CHECK as well as this schema.
 *
 * The uninstall rule's role check: a partner, an admin, a super_user, or a
 * lawyer in a firm with no active partner. Allowed in the demo: the reset puts
 * it back, and nothing leaves the firm.
 */
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string; agentId: string }> }) {
  const session = await getSession();
  if (!session?.user?.notionUserId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const { id, agentId: rawAgentId } = await params;
  const agentId = decodeURIComponent(rawAgentId);

  const validation = await validateBody(req, switchSchema);
  if (!validation.success) return validation.response;

  if (!maySwitchAgents(session.user.role, await activePartnerCount(session.firmId))) {
    return NextResponse.json({ error: 'Only a partner or an admin can change what an app’s agents may do.' }, { status: 403 });
  }

  const parsed = parseAppAgentId(agentId);
  if (!parsed || !/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const { data: installation } = await getServiceDbForFirm(session.firmId)
    .from('app_installations')
    .select('id, app_id, status')
    .eq('id', id)
    .neq('status', 'removed')
    .maybeSingle();
  if (!installation || installation.app_id !== parsed.appId) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const changed = await setInstallationAgentAutonomy(session.firmId, id, agentId, validation.data.autonomy, session.user.notionUserId);
  if (!changed) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  logAudit({
    firmId: session.firmId,
    entityType: 'AppAgent',
    entityId: agentId,
    entityName: parsed.agentKey,
    action: 'autonomy changed',
    fieldChanged: 'autonomy',
    oldValue: AUTONOMY_LABELS[changed.before],
    newValue: AUTONOMY_LABELS[changed.after],
    performedBy: session.user.notionUserId,
    performedByName: session.user.name,
    ipAddress: getClientIP(req),
  });
  return NextResponse.json({ ok: true, agentId, autonomy: changed.after });
}
