import { NextResponse, type NextRequest } from 'next/server';
import { requireOperator } from '@/lib/platform/auth';
import { allFirmIds, setPlatformSettings } from '@/lib/platform/firms';
import { loadPlatformSettings } from '@/lib/apps/instance-policy';
import { validateBody, platformSettingsSchema } from '@/lib/validation';
import { logOperatorAuditAcrossFirms, getClientIP } from '@/lib/audit';

/**
 * PATCH /api/platform/settings — the instance's two answers on apps from
 * outside (docs/rfcs/0001-implementation-spec.md, J4): whether a partner may
 * install one from its manifest address with no trusted catalog listing it,
 * and whether a version a catalog revokes is suspended in every firm. Each
 * reaches every tenant, so each change is audited into every firm's log.
 */
export async function PATCH(req: NextRequest) {
  const guard = await requireOperator();
  if (!guard.ok) return guard.response;

  const validation = await validateBody(req, platformSettingsSchema);
  if (!validation.success) return validation.response;
  const before = await loadPlatformSettings();
  await setPlatformSettings(validation.data, guard.operator.authUserId);

  const changed = (Object.keys(validation.data) as (keyof typeof validation.data)[])
    .filter((k) => validation.data[k] !== undefined && validation.data[k] !== before[k]);
  if (changed.length > 0) {
    logOperatorAuditAcrossFirms(await allFirmIds(), {
      entityType: 'PlatformSettings', entityName: 'Apps from outside', action: 'updated',
      fieldChanged: changed.join(', '),
      oldValue: JSON.stringify(Object.fromEntries(changed.map((k) => [k, before[k]]))),
      newValue: JSON.stringify(Object.fromEntries(changed.map((k) => [k, validation.data[k]]))),
      operator: guard.operator, ipAddress: getClientIP(req),
    });
  }
  return NextResponse.json({
    settings: { ...before, ...Object.fromEntries(Object.entries(validation.data).filter(([, v]) => v !== undefined)) },
  });
}
