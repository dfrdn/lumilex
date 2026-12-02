import { withApi } from '@/lib/api/v1/with-api';
import { endpoints } from '@/lib/api/v1/endpoints';
import { ApiProblem } from '@/lib/api/v1/problem';
import { notAllowed, ownInstallation } from '@/lib/api/v1/webhooks';
import { toDeliveryDto } from '@/lib/api/v1/dto/webhooks';
import { getEndpoint } from '@/lib/webhooks/endpoints';
import { sendTestPing } from '@/lib/webhooks/manage';

export const POST = withApi(endpoints.testWebhookEndpoint, async (ctx, { params }) => {
  const installation = await ownInstallation(ctx);
  const endpoint = await getEndpoint(ctx.firmId, installation.id, params.id);
  if (!endpoint) throw new ApiProblem('not_found');
  const sent = await sendTestPing(ctx.firmId, installation, endpoint);
  if (!sent.ok) throw notAllowed(sent.problems);
  ctx.audit({
    entityType: 'WebhookEndpoint',
    entityId: endpoint.id,
    action: 'test_sent',
    newValue: JSON.stringify({ delivery: sent.value.id, status: sent.value.status }),
  });
  return toDeliveryDto(sent.value);
});
