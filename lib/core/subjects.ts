import { ApiProblem } from '@/lib/api/v1/problem';
import type { Page, PageRequest } from '@/lib/api/v1/paging';
import { SUBJECT_COLUMNS, SUBJECT_TYPE_NAMES, toSubject, type SubjectDto, type SubjectType } from '@/lib/api/v1/dto/subjects';
import { installedSubjectTypes } from '@/lib/api/v1/subject-types';
import { requireScope, type CoreContext } from './context';
import { getOne, listPage } from './queries';

/*
 * Companies, marks and cases, as their stored status only: never the detail
 * tables, so no TIN, ID number or address. A type whose practice area the
 * firm has removed is not there (`app_not_installed`).
 */

export interface SubjectListQuery {
  type?: SubjectType;
}

export async function listSubjects(ctx: CoreContext, page: PageRequest, query: SubjectListQuery = {}): Promise<Page<SubjectDto>> {
  requireScope(ctx, 'subjects:read');
  const installed = await installedSubjectTypes(ctx.firmId);
  if (query.type && !installed.includes(query.type)) throw new ApiProblem('app_not_installed');
  const types = query.type ? [query.type] : installed;
  if (types.length === 0) return { data: [], next_cursor: null };
  return listPage(ctx.db, page, {
    table: 'subject_status', columns: SUBJECT_COLUMNS, key: 'subject_id', toDto: toSubject,
    updatedSince: { column: 'computed_at' },
    filter: (q) => q.in('type', types),
  });
}

export async function getSubject(ctx: CoreContext, id: string): Promise<SubjectDto> {
  requireScope(ctx, 'subjects:read');
  const [row, installed] = await Promise.all([
    getOne(ctx.db, 'subject_status', SUBJECT_COLUMNS, 'subject_id', id),
    installedSubjectTypes(ctx.firmId),
  ]);
  // A type core never serves (people) is not there; a served type whose area is removed says so.
  if (!(SUBJECT_TYPE_NAMES as string[]).includes(row.type as string)) throw new ApiProblem('not_found');
  if (!(installed as string[]).includes(row.type as string)) throw new ApiProblem('app_not_installed');
  return toSubject(row);
}
