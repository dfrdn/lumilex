import { withApi } from '@/lib/api/v1/with-api';
import { endpoints } from '@/lib/api/v1/endpoints';
import { coreContextForApi } from '@/lib/core/context';
import { listClients } from '@/lib/core/clients';

export const GET = withApi(endpoints.listClients, (ctx, { page }) => listClients(coreContextForApi(ctx), page));
