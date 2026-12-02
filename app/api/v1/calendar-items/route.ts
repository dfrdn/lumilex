import { withApi } from '@/lib/api/v1/with-api';
import { endpoints } from '@/lib/api/v1/endpoints';
import { coreContextForApi } from '@/lib/core/context';
import { listCalendarItems } from '@/lib/core/calendar';

export const GET = withApi(endpoints.listCalendarItems, (ctx, { query }) => listCalendarItems(coreContextForApi(ctx), query));
