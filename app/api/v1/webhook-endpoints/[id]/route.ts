import { withApi } from '@/lib/api/v1/with-api';
import { endpoints } from '@/lib/api/v1/endpoints';
import { ApiProblem } from '@/lib/api/v1/problem';
import { notAllowed, ownInstallation } from '@/lib/api/v1/webhooks';
import { toEndpointDto } from '@/lib/api/v1/dto/webhooks';
import { deleteEndpoint, getEndpoint } from '@/lib/webhooks/endpoints';
import { updateEndpointFor } from '@/lib/webhooks/manage';

export const PATCH = withApi(endpoints.updateWebhookEndpoint, async (ctx, { params, body }) => {
  const installation = await ownInstallation(ctx);
  const endpoint = await getEndpoint(ctx.firmId, installation.id, params.id);
  if (!endpoint) throw new ApiProblem('not_found');
  const updated = await updateEndpointFor(ctx.firmId, installation, endpoint, body);
  if (!updated.ok) throw notAllowed(updated.problems);
  ctx.audit({ entityType: 'WebhookEndpoint', entityId: endpoint.id, action: 'updated', newValue: JSON.stringify(body) });
  return toEndpointDto(updated.value);
});

export const DELETE = withApi(endpoints.deleteWebhookEndpoint, async (ctx, { params }) => {
  const installation = await ownInstallation(ctx);
  if (!(await deleteEndpoint(ctx.firmId, installation.id, params.id))) throw new ApiProblem('not_found');
  ctx.audit({ entityType: 'WebhookEndpoint', entityId: params.id, action: 'deleted' });
  return { object: 'webhook_endpoint' as const, id: params.id, deleted: true as const };
});
