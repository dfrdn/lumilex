import { withApi } from '@/lib/api/v1/with-api';
import { endpoints } from '@/lib/api/v1/endpoints';
import { coreContextForApi } from '@/lib/core/context';
import { listMatters } from '@/lib/core/matters';

export const GET = withApi(endpoints.listMatters, (ctx, { page, query }) => listMatters(coreContextForApi(ctx), page, query));
