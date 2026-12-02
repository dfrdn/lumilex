import type { Page, PageRequest } from '@/lib/api/v1/paging';
import { DELIVERABLE_COLUMNS, toDeliverable, type DeliverableDto } from '@/lib/api/v1/dto/deliverables';
import { CLOSED_STATUSES } from '@/lib/deliverable-status';
import { pgInList } from '@/lib/postgrest';
import { requireScope, type CoreContext } from './context';
import { getOne, listPage } from './queries';

export interface DeliverableListQuery {
  matter_id?: string;
  /** 'true': open work only; 'false': closed only (finalized or archived). */
  open?: 'true' | 'false';
}

export function listDeliverables(ctx: CoreContext, page: PageRequest, query: DeliverableListQuery = {}): Promise<Page<DeliverableDto>> {
  requireScope(ctx, 'deliverables:read');
  return listPage(ctx.db, page, {
    table: 'deliverables', columns: DELIVERABLE_COLUMNS, key: 'notion_id', toDto: toDeliverable, updatedSince: 'edited',
    filter: (q) => {
      let f = q;
      if (query.matter_id) f = f.eq('matter_id', query.matter_id);
      if (query.open === 'true') f = f.not('status', 'in', pgInList(CLOSED_STATUSES));
      if (query.open === 'false') f = f.in('status', [...CLOSED_STATUSES]);
      return f;
    },
  });
}

export async function getDeliverable(ctx: CoreContext, id: string): Promise<DeliverableDto> {
  requireScope(ctx, 'deliverables:read');
  return toDeliverable(await getOne(ctx.db, 'deliverables', DELIVERABLE_COLUMNS, 'notion_id', id));
}
