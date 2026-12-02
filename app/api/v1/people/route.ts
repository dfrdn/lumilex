import { withApi } from '@/lib/api/v1/with-api';
import { endpoints } from '@/lib/api/v1/endpoints';
import { coreContextForApi } from '@/lib/core/context';
import { listPeople } from '@/lib/core/people';

export const GET = withApi(endpoints.listPeople, (ctx, { page, query }) => listPeople(coreContextForApi(ctx), page, query));
