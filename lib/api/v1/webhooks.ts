import { loadWebhookInstallation, type WebhookInstallation } from '@/lib/webhooks/endpoints';
import type { ApiContext } from './with-api';
import { ApiProblem } from './problem';

/*
 * The calling app's own installation, as the webhook and event endpoints need
 * it: its approved hosts and events. Read on the firm's scoped client by the
 * id the key resolved to, so an app only ever reaches its own.
 */
export async function ownInstallation(ctx: ApiContext): Promise<WebhookInstallation> {
  const installation = await loadWebhookInstallation(ctx.firmId, ctx.app.installationId);
  if (!installation) throw new ApiProblem('app_not_installed');
  return installation;
}

/** A 422 naming each thing outside what the firm approved. */
export function notAllowed(problems: string[]): ApiProblem {
  return new ApiProblem('webhook_not_allowed', {
    errors: problems.map((p) => {
      const [field, ...rest] = p.split(': ');
      return rest.length > 0 ? { pointer: `/${field}`, detail: rest.join(': ') } : { pointer: '', detail: p };
    }),
  });
}
