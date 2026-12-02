import type { Page, PageRequest } from '@/lib/api/v1/paging';
import { TIME_COLUMNS, toTimeEntry, type TimeEntryDto } from '@/lib/api/v1/dto/time';
import { requireScope, type CoreContext } from './context';
import { listPage } from './queries';

export interface TimeListQuery {
  from?: string;
  to?: string;
  matter_id?: string;
}

export function listTimeEntries(ctx: CoreContext, page: PageRequest, query: TimeListQuery = {}): Promise<Page<TimeEntryDto>> {
  requireScope(ctx, 'time:read');
  return listPage(ctx.db, page, {
    table: 'dtr', columns: TIME_COLUMNS, key: 'notion_id', toDto: toTimeEntry, updatedSince: { column: 'updated_at' },
    filter: (q) => {
      let f = q;
      if (query.from) f = f.gte('date', query.from);
      if (query.to) f = f.lte('date', query.to);
      if (query.matter_id) f = f.eq('matter_id', query.matter_id);
      return f;
    },
  });
}
