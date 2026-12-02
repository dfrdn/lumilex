import type { Page, PageRequest } from '@/lib/api/v1/paging';
import { PERSON_COLUMNS, toPerson, type PersonDto } from '@/lib/api/v1/dto/people';
import { requireScope, type CoreContext } from './context';
import { listPage } from './queries';

export interface PeopleListQuery {
  active?: 'true' | 'false';
}

/** The firm's staff: id, name, role and email. Never a salary, which no JWT can read anyway. */
export function listPeople(ctx: CoreContext, page: PageRequest, query: PeopleListQuery = {}): Promise<Page<PersonDto>> {
  requireScope(ctx, 'people:read');
  return listPage(ctx.db, page, {
    table: 'team', columns: PERSON_COLUMNS, key: 'person_id', toDto: toPerson, updatedSince: null,
    filter: (q) => (query.active ? q.eq('active', query.active === 'true') : q),
  });
}
