import { withApi } from '@/lib/api/v1/with-api';
import { endpoints } from '@/lib/api/v1/endpoints';
import { coreContextForApi } from '@/lib/core/context';
import { completeUpload } from '@/lib/core/files';

export const POST = withApi(endpoints.completeUpload, (ctx, { params, body }) => completeUpload(coreContextForApi(ctx), params.id, body));
