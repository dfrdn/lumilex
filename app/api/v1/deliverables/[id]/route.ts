import { withApi } from '@/lib/api/v1/with-api';
import { endpoints } from '@/lib/api/v1/endpoints';
import { coreContextForApi } from '@/lib/core/context';
import { getDeliverable } from '@/lib/core/deliverables';

export const GET = withApi(endpoints.getDeliverable, (ctx, { params }) => getDeliverable(coreContextForApi(ctx), params.id));
