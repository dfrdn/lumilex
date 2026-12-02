import { withApi } from '@/lib/api/v1/with-api';
import { endpoints } from '@/lib/api/v1/endpoints';
import { coreContextForApi } from '@/lib/core/context';
import { getSubject } from '@/lib/core/subjects';

export const GET = withApi(endpoints.getSubject, (ctx, { params }) => getSubject(coreContextForApi(ctx), params.id));
