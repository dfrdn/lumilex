import { withApi } from '@/lib/api/v1/with-api';
import { endpoints } from '@/lib/api/v1/endpoints';
import { coreContextForApi } from '@/lib/core/context';
import { beginUpload } from '@/lib/core/files';

export const POST = withApi(endpoints.createUpload, (ctx, { body }) => beginUpload(coreContextForApi(ctx), body));
