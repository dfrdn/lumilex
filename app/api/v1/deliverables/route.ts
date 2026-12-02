import { withApi } from '@/lib/api/v1/with-api';
import { endpoints } from '@/lib/api/v1/endpoints';
import { coreContextForApi } from '@/lib/core/context';
import { listDeliverables } from '@/lib/core/deliverables';

export const GET = withApi(endpoints.listDeliverables, (ctx, { page, query }) => listDeliverables(coreContextForApi(ctx), page, query));
