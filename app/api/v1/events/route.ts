import { withApi } from '@/lib/api/v1/with-api';
import { endpoints } from '@/lib/api/v1/endpoints';
import { ownInstallation } from '@/lib/api/v1/webhooks';
import { encodeCursor } from '@/lib/api/v1/paging';
import { ApiProblem } from '@/lib/api/v1/problem';
import { scopeCovers } from '@/lib/apps/scopes';
import { EVENT_TYPES, buildEnvelope, isEventType, type EventRow } from '@/lib/events/catalog';
import { getServiceDbForFirm } from '@/lib/tenancy/service-db';
import { visibleRecords } from '@/lib/webhooks/visibility';

/**
 * The pull feed: the outbox webhooks are sent from, read for this app. Only
 * the types the firm approved for it whose scope this key holds, never from
 * before it was installed, and only events about records it can read as its
 * own account — the same filter a delivery passes.
 */
export const GET = withApi(endpoints.listEvents, async (ctx, { page, query }) => {
  const installation = await ownInstallation(ctx);
  const types = installation.eventTypes.filter((t) => isEventType(t) && scopeCovers(ctx.scopes, EVENT_TYPES[t]));
  if (query.type && !types.includes(query.type)) {
    throw new ApiProblem('validation_failed', { errors: [{ pointer: '/type', detail: 'not an event this key may read' }] });
  }
  if (types.length === 0) return { data: [], next_cursor: null };
  if (page.after !== null && typeof page.after !== 'number') {
    throw new ApiProblem('validation_failed', { errors: [{ pointer: '/cursor', detail: 'cursor is not one this API issued' }] });
  }

  let q = getServiceDbForFirm(ctx.firmId)
    .from('app_events')
    .select('id, event_id, type, resource_type, resource_id, matter_id, parent_id, changed, actor_type, occurred_at')
    .in('type', query.type ? [query.type] : types)
    .gte('occurred_at', installation.installedAt);
  if (page.after !== null) q = q.gt('id', page.after);
  const { data, error } = await q.order('id', { ascending: true }).limit(page.limit + 1);
  if (error) throw new Error(`app_events read failed: ${error.message}`);

  const rows = (data ?? []) as unknown as (EventRow & { id: number })[];
  const more = rows.length > page.limit;
  const kept = more ? rows.slice(0, page.limit) : rows;
  const visible = await visibleRecords(ctx.db, kept.map((r) => ({ object: r.resource_type, id: r.resource_id })));
  return {
    data: kept.filter((r) => visible.has(`${r.resource_type}:${r.resource_id}`)).map((r) => buildEnvelope(r, installation.id)),
    next_cursor: more && kept.length > 0 ? encodeCursor(Number(kept[kept.length - 1].id)) : null,
  };
});
