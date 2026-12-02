import { withApi } from '@/lib/api/v1/with-api';
import { endpoints } from '@/lib/api/v1/endpoints';
import { ApiProblem } from '@/lib/api/v1/problem';
import { ownInstallation } from '@/lib/api/v1/webhooks';
import { rotateSecret } from '@/lib/webhooks/endpoints';

export const POST = withApi(endpoints.rotateWebhookSecret, async (ctx, { params, body }) => {
  const installation = await ownInstallation(ctx);
  const rotated = await rotateSecret(ctx.firmId, installation.id, params.id, body.overlap !== false);
  if (!rotated) throw new ApiProblem('not_found');
  ctx.audit({ entityType: 'WebhookEndpoint', entityId: params.id, action: 'secret_rotated', newValue: JSON.stringify({ overlap: body.overlap !== false }) });
  return { object: 'webhook_secret' as const, endpoint_id: params.id, secret: rotated.secret, previous_valid_until: rotated.previousUntil };
});
