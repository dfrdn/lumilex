import { withApi } from '@/lib/api/v1/with-api';
import { endpoints } from '@/lib/api/v1/endpoints';
import { coreContextForApi } from '@/lib/core/context';
import { getClient } from '@/lib/core/clients';

export const GET = withApi(endpoints.getClient, (ctx, { params }) => getClient(coreContextForApi(ctx), params.id));
