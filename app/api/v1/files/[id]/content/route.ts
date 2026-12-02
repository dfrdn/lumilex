import { withApi, redirectTo } from '@/lib/api/v1/with-api';
import { endpoints } from '@/lib/api/v1/endpoints';
import { coreContextForApi } from '@/lib/core/context';
import { fileDownloadUrl } from '@/lib/core/files';

export const GET = withApi(endpoints.getFileContent, async (ctx, { params, query }) =>
  redirectTo(await fileDownloadUrl(coreContextForApi(ctx), params.id, Number(query.attachment ?? '0'))));
