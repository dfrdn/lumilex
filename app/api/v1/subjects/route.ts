import { withApi } from '@/lib/api/v1/with-api';
import { endpoints } from '@/lib/api/v1/endpoints';
import { coreContextForApi } from '@/lib/core/context';
import { listSubjects } from '@/lib/core/subjects';

export const GET = withApi(endpoints.listSubjects, (ctx, { page, query }) => listSubjects(coreContextForApi(ctx), page, query));
