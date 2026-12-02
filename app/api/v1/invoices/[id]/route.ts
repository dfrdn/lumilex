import { withApi } from '@/lib/api/v1/with-api';
import { endpoints } from '@/lib/api/v1/endpoints';
import { coreContextForApi } from '@/lib/core/context';
import { getInvoice } from '@/lib/core/invoices';

export const GET = withApi(endpoints.getInvoice, (ctx, { params }) => getInvoice(coreContextForApi(ctx), params.id));
