import { logAppAudit, logAudit } from '@/lib/audit';
import type { CoreContext } from './context';

export interface CoreAuditEntry {
  entityType: string;
  entityId?: string;
  entityName?: string;
  action: string;
  fieldChanged?: string;
  newValue?: string;
}

/**
 * Record a write or a download in the firm's audit log as whoever made it: a
 * person's row is `human`, an app's is `app` with its installation and key
 * (lib/audit.ts keeps the two apart). Fire-and-forget, like both of them.
 */
export function recordAudit(ctx: CoreContext, entry: CoreAuditEntry): void {
  const ipAddress = ctx.ip ?? undefined;
  if (ctx.actor.kind === 'person') {
    logAudit({ firmId: ctx.firmId, performedBy: ctx.actor.personId, performedByName: ctx.actor.name, ipAddress, ...entry });
    return;
  }
  logAppAudit({
    firmId: ctx.firmId,
    appId: ctx.actor.appId,
    installationId: ctx.actor.installationId,
    tokenId: ctx.actor.tokenId,
    principalId: ctx.actor.principalId,
    appName: ctx.actor.appName,
    ipAddress,
    ...entry,
  });
}
