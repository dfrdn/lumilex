import { NextResponse, type NextRequest } from 'next/server';
import { requireOperator } from '@/lib/platform/auth';
import { allFirmIds, listAppPolicy, setAppBlocked } from '@/lib/platform/firms';
import { appById } from '@/lib/apps/registry';
import { validateBody, appBlockSchema } from '@/lib/validation';
import { logOperatorAuditAcrossFirms, getClientIP } from '@/lib/audit';

/**
 * The instance's block list. A blocked app cannot be installed, requested or
 * approved by any firm, and is off where it is installed; uninstalling it stays
 * open. A block reaches every tenant, so it is audited into every firm's log.
 */

/** A built-in id, or a third-party one (reversed host, then a name). `co.lumilex.*` is reserved. */
function knownAppId(appId: string): boolean {
  if (appById(appId)) return true;
  return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(appId) && appId.length <= 120 && !appId.startsWith('co.lumilex.');
}

async function change(req: NextRequest, appId: string, blocked: boolean, reason: string, operator: Parameters<typeof logOperatorAuditAcrossFirms>[1]['operator']) {
  await setAppBlocked(appId, blocked, reason, operator.authUserId);
  logOperatorAuditAcrossFirms(await allFirmIds(), {
    entityType: 'App',
    entityId: appId,
    entityName: appById(appId)?.name ?? appId,
    action: blocked ? 'blocked' : 'unblocked',
    newValue: reason,
    operator,
    ipAddress: getClientIP(req),
  });
  return NextResponse.json({ policy: await listAppPolicy() });
}

export async function PUT(req: NextRequest, { params }: { params: Promise<{ appId: string }> }) {
  const guard = await requireOperator();
  if (!guard.ok) return guard.response;

  const { appId } = await params;
  if (!knownAppId(appId)) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const validation = await validateBody(req, appBlockSchema);
  if (!validation.success) return validation.response;

  return change(req, appId, true, validation.data.reason, guard.operator);
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ appId: string }> }) {
  const guard = await requireOperator();
  if (!guard.ok) return guard.response;

  const { appId } = await params;
  if (!knownAppId(appId)) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  return change(req, appId, false, '', guard.operator);
}
