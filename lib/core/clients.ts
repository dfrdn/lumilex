import type { Page, PageRequest } from '@/lib/api/v1/paging';
import { CLIENT_COLUMNS, toClient, type ClientDto } from '@/lib/api/v1/dto/clients';
import { requireScope, type CoreContext } from './context';
import { getOne, listPage } from './queries';

export function listClients(ctx: CoreContext, page: PageRequest): Promise<Page<ClientDto>> {
  requireScope(ctx, 'clients:read');
  return listPage(ctx.db, page, { table: 'clients', columns: CLIENT_COLUMNS, key: 'notion_id', toDto: toClient, updatedSince: 'edited' });
}

export async function getClient(ctx: CoreContext, id: string): Promise<ClientDto> {
  requireScope(ctx, 'clients:read');
  return toClient(await getOne(ctx.db, 'clients', CLIENT_COLUMNS, 'notion_id', id));
}
