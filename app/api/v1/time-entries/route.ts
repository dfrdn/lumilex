import { withApi } from '@/lib/api/v1/with-api';
import { endpoints } from '@/lib/api/v1/endpoints';
import { coreContextForApi } from '@/lib/core/context';
import { listTimeEntries } from '@/lib/core/time';

export const GET = withApi(endpoints.listTimeEntries, (ctx, { page, query }) => listTimeEntries(coreContextForApi(ctx), page, query));
