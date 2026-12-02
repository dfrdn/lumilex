import { withApi } from '@/lib/api/v1/with-api';
import { endpoints } from '@/lib/api/v1/endpoints';
import { ownInstallation } from '@/lib/api/v1/webhooks';
import { scopeCovers } from '@/lib/apps/scopes';
import { EVENT_CATALOG, EVENT_TYPE_NAMES } from '@/lib/events/catalog';

export const GET = withApi(endpoints.listEventTypes, async (ctx) => {
  const installation = await ownInstallation(ctx);
  return {
    data: EVENT_TYPE_NAMES.map((type) => {
      const def = EVENT_CATALOG[type];
      const consented = installation.eventTypes.includes(type);
      return {
        object: 'event_type' as const,
        type,
        object_type: def.object,
        summary: def.summary,
        scope: def.scope,
        changed: [...def.changed],
        consented,
        available: consented && scopeCovers(ctx.scopes, def.scope),
      };
    }),
    next_cursor: null,
  };
});
