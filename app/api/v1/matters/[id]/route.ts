import { withApi } from '@/lib/api/v1/with-api';
import { endpoints } from '@/lib/api/v1/endpoints';
import { coreContextForApi } from '@/lib/core/context';
import { getMatter } from '@/lib/core/matters';

export const GET = withApi(endpoints.getMatter, (ctx, { params }) => getMatter(coreContextForApi(ctx), params.id));
