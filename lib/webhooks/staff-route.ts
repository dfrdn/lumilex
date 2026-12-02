import { apiFeatureFor } from '@/lib/apps/api-feature';
import { NextResponse } from 'next/server';
import type { Session } from '@/lib/session';
import { getClientIP, logAudit } from '@/lib/audit';
import { activePartnerCount } from '@/lib/apps/partners';
import { resolveFeature } from '@/lib/firm/features';
import { decideWebhookChange, type WebhookAction } from './rules';
import { loadWebhookInstallation, type WebhookInstallation } from './endpoints';

/*
 * The staff side of webhooks: one of the firm's own apps, on its page. Every
 * route names the installation, and asks the webhook rule
 * (lib/webhooks/rules.ts) whether this person may do this to it. Making an
 * endpoint, or changing one (a new address or events, switching it on, a new
 * secret, a test, a redelivery), also needs the firm's Developer API: with it
 * off, apps are told nothing, as the cron skips the firm. Reading the log,
 * switching an endpoint off and removing one never do.
 */

export async function webhookTarget(
  session: Session,
  installationId: string,
  action: WebhookAction,
): Promise<{ installation: WebhookInstallation; response?: undefined } | { installation?: undefined; response: NextResponse }> {
  const installation = await loadWebhookInstallation(session.firmId, installationId);
  if (!installation) return { response: NextResponse.json({ error: 'Not found' }, { status: 404 }) };
  const decision = decideWebhookChange({
    action,
    actor: { role: session.user.role, active: true },
    firm: { activePartners: await activePartnerCount(session.firmId) },
    installation,
  });
  if (!decision.ok) return { response: NextResponse.json({ error: decision.reason, message: decision.message }, { status: 403 }) };
  if (action === 'create' || action === 'change') {
    const api = await resolveFeature(session.firmId, apiFeatureFor(installation.kind));
    if (!api.available) {
      return {
        response: NextResponse.json(
          { error: 'feature_disabled', reason: api.reason, message: installation.kind === 'connected'
            ? 'Connected apps are switched off for this firm, so its apps are sent nothing.'
            : 'The Developer API is switched off for this firm, so its apps are sent nothing.' },
          { status: 403 },
        ),
      };
    }
  }
  return { installation };
}

export function refusedEndpoint(problems: string[]): NextResponse {
  return NextResponse.json({ error: 'webhook_not_allowed', message: problems.join('; '), details: problems }, { status: 422 });
}

export function auditWebhook(
  req: Request,
  session: Session,
  installation: WebhookInstallation,
  entityId: string,
  action: string,
  newValue?: unknown,
): void {
  logAudit({
    firmId: session.firmId,
    entityType: 'WebhookEndpoint',
    entityId,
    action,
    newValue: JSON.stringify({ app: installation.appId, ...(newValue && typeof newValue === 'object' ? newValue : {}) }),
    performedBy: session.user.notionUserId,
    performedByName: session.user.name,
    ipAddress: getClientIP(req),
  });
}
