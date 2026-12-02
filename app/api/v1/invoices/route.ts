import { withApi } from '@/lib/api/v1/with-api';
import { endpoints } from '@/lib/api/v1/endpoints';
import { coreContextForApi } from '@/lib/core/context';
import { listInvoices } from '@/lib/core/invoices';

export const GET = withApi(endpoints.listInvoices, (ctx, { page, query }) => listInvoices(coreContextForApi(ctx), page, query));
