import { withApi } from '@/lib/api/v1/with-api';
import { endpoints } from '@/lib/api/v1/endpoints';
import { coreContextForApi } from '@/lib/core/context';
import { getTask, updateTask } from '@/lib/core/tasks';

export const GET = withApi(endpoints.getTask, (ctx, { params }) => getTask(coreContextForApi(ctx), params.id));

export const PATCH = withApi(endpoints.updateTask, (ctx, { params, body }) => updateTask(coreContextForApi(ctx), params.id, body));
