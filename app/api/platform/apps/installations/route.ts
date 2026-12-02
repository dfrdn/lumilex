import { NextResponse, type NextRequest } from 'next/server';
import { requireOperator } from '@/lib/platform/auth';
import { findFirmForOperator, listFirmsForOperator } from '@/lib/platform/firms';
import { readFirmInstallations } from '@/lib/platform/firm-detail';
import { logOperatorAudit, getClientIP } from '@/lib/audit';

/**
 * Every firm's installed apps. Without `firmId`, a count per firm — like the
 * firms list, a platform-level fact about which tenants exist, so not audited.
 * With `firmId`, that firm's installations, which is a look inside the tenant
 * and lands in its own audit log, as opening /platform/firms/[id] does.
 */
export async function GET(req: NextRequest) {
  const guard = await requireOperator();
  if (!guard.ok) return guard.response;

  const firmId = req.nextUrl.searchParams.get('firmId');
  if (!firmId) {
    const firms = await listFirmsForOperator();
    const counts = await Promise.all(
      firms.map(async (f) => ({ firmId: f.id, name: f.name, installed: (await readFirmInstallations(f.id)).length })),
    );
    return NextResponse.json({ firms: counts });
  }

  const firm = await findFirmForOperator(firmId);
  if (!firm) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const installations = await readFirmInstallations(firm.id);
  logOperatorAudit({
    firmId: firm.id,
    entityType: 'App',
    entityName: firm.name,
    action: 'viewed',
    newValue: 'installations',
    operator: guard.operator,
    ipAddress: getClientIP(req),
  });
  return NextResponse.json({ firmId: firm.id, installations });
}
