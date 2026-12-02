import { withApi } from '@/lib/api/v1/with-api';
import { endpoints } from '@/lib/api/v1/endpoints';
import { coreContextForApi } from '@/lib/core/context';
import { createTask, listTasks } from '@/lib/core/tasks';

export const GET = withApi(endpoints.listTasks, (ctx, { page, query }) => listTasks(coreContextForApi(ctx), page, query));

export const POST = withApi(endpoints.createTask, (ctx, { body }) => createTask(coreContextForApi(ctx), body));
