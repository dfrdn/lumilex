import { withApi } from '@/lib/api/v1/with-api';
import { endpoints } from '@/lib/api/v1/endpoints';
import { ApiProblem } from '@/lib/api/v1/problem';
import { ownInstallation } from '@/lib/api/v1/webhooks';
import { toDeliveryDto } from '@/lib/api/v1/dto/webhooks';
import { getDelivery, redeliver } from '@/lib/webhooks/endpoints';
import { visibleDeliveries } from '@/lib/webhooks/visibility';

export const POST = withApi(endpoints.redeliverWebhook, async (ctx, { params }) => {
  const installation = await ownInstallation(ctx);
  const delivery = await getDelivery(ctx.firmId, installation.id, params.id);
  if (!delivery || (await visibleDeliveries(ctx.db, [delivery], ctx.scopes)).length === 0) throw new ApiProblem('not_found');
  const queued = await redeliver(ctx.firmId, delivery.id);
  if (!queued) throw new ApiProblem('not_found', { detail: 'This delivery is being sent right now.' });
  ctx.audit({ entityType: 'WebhookDelivery', entityId: delivery.id, action: 'redelivered' });
  return toDeliveryDto(queued);
});
