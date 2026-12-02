import type { Page, PageRequest } from '@/lib/api/v1/paging';
import { MATTER_COLUMNS, toMatter, type MatterDto } from '@/lib/api/v1/dto/matters';
import { requireScope, type CoreContext } from './context';
import { getOne, listPage } from './queries';

export interface MatterListQuery {
  client_id?: string;
  status?: string;
}

export function listMatters(ctx: CoreContext, page: PageRequest, query: MatterListQuery = {}): Promise<Page<MatterDto>> {
  requireScope(ctx, 'matters:read');
  return listPage(ctx.db, page, {
    table: 'matters', columns: MATTER_COLUMNS, key: 'notion_id', toDto: toMatter, updatedSince: 'edited',
    filter: (q) => {
      let f = q;
      if (query.client_id) f = f.eq('client_id', query.client_id);
      if (query.status) f = f.eq('status', query.status);
      return f;
    },
  });
}

export async function getMatter(ctx: CoreContext, id: string): Promise<MatterDto> {
  requireScope(ctx, 'matters:read');
  return toMatter(await getOne(ctx.db, 'matters', MATTER_COLUMNS, 'notion_id', id));
}
