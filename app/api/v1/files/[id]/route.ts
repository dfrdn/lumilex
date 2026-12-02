import { withApi } from '@/lib/api/v1/with-api';
import { endpoints } from '@/lib/api/v1/endpoints';
import { coreContextForApi } from '@/lib/core/context';
import { getFile } from '@/lib/core/files';

export const GET = withApi(endpoints.getFile, (ctx, { params }) => getFile(coreContextForApi(ctx), params.id));
