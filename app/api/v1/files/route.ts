import { withApi } from '@/lib/api/v1/with-api';
import { endpoints } from '@/lib/api/v1/endpoints';
import { coreContextForApi } from '@/lib/core/context';
import { listFiles } from '@/lib/core/files';

export const GET = withApi(endpoints.listFiles, (ctx, { page, query }) => listFiles(coreContextForApi(ctx), page, query));
