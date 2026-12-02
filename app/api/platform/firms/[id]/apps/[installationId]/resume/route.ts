import { NextResponse, type NextRequest } from 'next/server';
import { requireOperator } from '@/lib/platform/auth';
import { findFirmForOperator } from '@/lib/platform/firms';
import { readSuspendedInstallations, resumeInstallation } from '@/lib/platform/firm-detail';
import { RESUME_REFUSAL_TEXT } from '@/lib/apps/catalog-apply';
import { logOperatorAudit, getClientIP } from '@/lib/audit';

/**
 * Resume a connected app a trusted catalog suspended in this firm
 * (docs/rfcs/0001-implementation-spec.md, K3). The only way one runs again
 * short of a partner removing it and installing a fixed version.
 *
 * Refused while the catalog's revocation stands — the rule the catalog cron
 * suspends by, so a resumed app is never suspended again by the next sync —
 * or while the instance blocks the app. Nothing the firm approved changes:
 * the row goes back to active with the grant it had. Recorded as the
 * operator in the firm's consent trail and audit log, and the firm's
 * partners are told.
 */

const STATUS = {
  not_found: 404,
  not_suspended: 409,
  not_connected: 409,
  blocked_by_operator: 403,
  app_revoked: 403,
} as const;

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string; installationId: string }> },
) {
  const guard = await requireOperator();
  if (!guard.ok) return guard.response;
  const { operator } = guard;

  const { id, installationId } = await params;
  const firm = await findFirmForOperator(id);
  if (!firm) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(installationId)) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const outcome = await resumeInstallation(firm.id, installationId, operator);
  if (!outcome.ok) {
    return NextResponse.json(
      {
        error: outcome.reason === 'not_found' ? 'No such installation in this firm.' : RESUME_REFUSAL_TEXT[outcome.reason],
        code: outcome.reason,
      },
      { status: STATUS[outcome.reason] },
    );
  }

  logOperatorAudit({
    firmId: firm.id,
    entityType: 'App',
    entityId: outcome.appId,
    entityName: outcome.name,
    action: 'resumed',
    oldValue: outcome.reason ?? undefined,
    newValue: JSON.stringify({ version: outcome.version, installationId }),
    operator,
    ipAddress: getClientIP(req),
  });

  return NextResponse.json({ ok: true, suspended: await readSuspendedInstallations(firm.id) });
}
