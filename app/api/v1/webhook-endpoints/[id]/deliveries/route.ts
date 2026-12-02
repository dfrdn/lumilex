import { withApi } from '@/lib/api/v1/with-api';
import { endpoints } from '@/lib/api/v1/endpoints';
import { ApiProblem } from '@/lib/api/v1/problem';
import { encodeCursor } from '@/lib/api/v1/paging';
import { ownInstallation } from '@/lib/api/v1/webhooks';
import { toDeliveryDto } from '@/lib/api/v1/dto/webhooks';
import { getEndpoint, listDeliveries } from '@/lib/webhooks/endpoints';
import { visibleDeliveries } from '@/lib/webhooks/visibility';

/**
 * The endpoint's delivery log, narrowed like the pull feed: only events whose
 * read scope this key holds, about records the app can read as its own
 * account, and its test pings. A delivery the app was never told about is
 * not a row it is shown either.
 */
export const GET = withApi(endpoints.listWebhookDeliveries, async (ctx, { params, page }) => {
  const installation = await ownInstallation(ctx);
  const endpoint = await getEndpoint(ctx.firmId, installation.id, params.id);
  if (!endpoint) throw new ApiProblem('not_found');
  if (page.after !== null && typeof page.after !== 'number') {
    throw new ApiProblem('validation_failed', { errors: [{ pointer: '/cursor', detail: 'cursor is not one this API issued' }] });
  }
  const rows = await listDeliveries(ctx.firmId, endpoint.id, { limit: page.limit + 1, before: page.after });
  const more = rows.length > page.limit;
  const kept = more ? rows.slice(0, page.limit) : rows;
  const shown = await visibleDeliveries(ctx.db, kept, ctx.scopes);
  return {
    data: shown.map(toDeliveryDto),
    next_cursor: more && kept.length > 0 ? encodeCursor(kept[kept.length - 1].eventRowId) : null,
  };
});
