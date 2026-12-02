import { withApi } from '@/lib/api/v1/with-api';
import { endpoints } from '@/lib/api/v1/endpoints';
import { notAllowed, ownInstallation } from '@/lib/api/v1/webhooks';
import { toEndpointDto } from '@/lib/api/v1/dto/webhooks';
import { listEndpoints } from '@/lib/webhooks/endpoints';
import { createEndpointFor } from '@/lib/webhooks/manage';

export const GET = withApi(endpoints.listWebhookEndpoints, async (ctx) => {
  const installation = await ownInstallation(ctx);
  return { data: (await listEndpoints(ctx.firmId, installation.id)).map(toEndpointDto), next_cursor: null };
});

export const POST = withApi(endpoints.createWebhookEndpoint, async (ctx, { body }) => {
  const installation = await ownInstallation(ctx);
  const made = await createEndpointFor(ctx.firmId, installation, { url: body.url, events: body.events, description: body.description }, ctx.principal.id);
  if (!made.ok) throw notAllowed(made.problems);
  ctx.audit({
    entityType: 'WebhookEndpoint', entityId: made.value.endpoint.id, action: 'created',
    newValue: JSON.stringify({ url: made.value.endpoint.url, events: made.value.endpoint.events }),
  });
  return { ...toEndpointDto(made.value.endpoint), secret: made.value.secret };
});
