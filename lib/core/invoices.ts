import { ApiProblem } from '@/lib/api/v1/problem';
import type { Page, PageRequest } from '@/lib/api/v1/paging';
import type { Row } from '@/lib/api/v1/dto/common';
import { INVOICE_COLUMNS, PAYMENT_COLUMNS, toInvoice, type InvoiceDto } from '@/lib/api/v1/dto/invoices';
import { requireScope, type CoreContext } from './context';
import { getOne, listPage } from './queries';

export interface InvoiceListQuery {
  client_id?: string;
  status?: string;
}

export function listInvoices(ctx: CoreContext, page: PageRequest, query: InvoiceListQuery = {}): Promise<Page<InvoiceDto>> {
  requireScope(ctx, 'invoices:read');
  return listPage(ctx.db, page, {
    table: 'invoices', columns: INVOICE_COLUMNS, key: 'id', toDto: (r) => toInvoice(r), updatedSince: { column: 'updated_at' },
    filter: (q) => {
      let f = q;
      if (query.client_id) f = f.eq('client_id', query.client_id);
      if (query.status) f = f.eq('status', query.status);
      return f;
    },
  });
}

/** One invoice with its payments. Its id is an integer; anything else is not one. */
export async function getInvoice(ctx: CoreContext, id: string): Promise<InvoiceDto> {
  requireScope(ctx, 'invoices:read');
  if (!/^\d{1,12}$/.test(id)) throw new ApiProblem('not_found');
  const invoice = await getOne(ctx.db, 'invoices', INVOICE_COLUMNS, 'id', Number(id));
  const { data, error } = await ctx.db
    .from('invoice_payments').select(PAYMENT_COLUMNS).eq('invoice_id', Number(id)).order('id').limit(200);
  if (error) throw new Error(`invoice_payments read failed: ${error.message}`);
  return toInvoice(invoice, (data ?? []) as unknown as Row[]);
}
