import type { SupabaseClient } from '@supabase/supabase-js';
import { pageOf, type Page, type PageRequest } from '@/lib/api/v1/paging';
import { ApiProblem } from '@/lib/api/v1/problem';
import { updatedSinceFilter, type Row } from '@/lib/api/v1/dto/common';

/*
 * The two reads every core resource makes, on the caller's own client (RLS
 * decides the rows): one keyset page of a list, and one row by id. A row RLS
 * hides and a row that does not exist answer the same `not_found`.
 */

type Select = ReturnType<ReturnType<SupabaseClient['from']>['select']>;

export interface ListSpec<T> {
  table: string;
  columns: string;
  /** The unique column the list is ordered and keyed on. */
  key: string;
  toDto: (row: Row) => T;
  /** How `updated_since` filters this table: the legacy edit stamp, a plain column, or not at all. */
  updatedSince?: 'edited' | { column: string } | null;
  filter?: (q: Select) => Select;
}

export async function listPage<T>(db: SupabaseClient, page: PageRequest, spec: ListSpec<T>): Promise<Page<T>> {
  let q = db.from(spec.table).select(spec.columns) as Select;
  if (spec.filter) q = spec.filter(q);
  if (page.updatedSince && spec.updatedSince) {
    q = spec.updatedSince === 'edited'
      ? q.or(updatedSinceFilter(page.updatedSince))
      : q.gte(spec.updatedSince.column, page.updatedSince);
  }
  if (page.after !== null) q = q.gt(spec.key, page.after);
  const { data, error } = await q.order(spec.key, { ascending: true }).limit(page.limit + 1);
  if (error) {
    // A cursor whose key is not of the list's type (text on an integer key) was not issued by this list.
    if (error.code === '22P02' && page.after !== null) {
      throw new ApiProblem('validation_failed', { errors: [{ pointer: '/cursor', detail: 'cursor is not one this API issued' }] });
    }
    throw new Error(`${spec.table} list failed: ${error.message}`);
  }
  return pageOf((data ?? []) as unknown as Row[], page.limit, (r) => r[spec.key] as string | number, spec.toDto);
}

export async function getOne(db: SupabaseClient, table: string, columns: string, key: string, id: string | number): Promise<Row> {
  const { data, error } = await db.from(table).select(columns).eq(key, id).maybeSingle();
  if (error) {
    // A malformed id for a typed key (an invoice's integer) is not an error, it is nothing.
    if (error.code === '22P02') throw new ApiProblem('not_found');
    throw new Error(`${table} read failed: ${error.message}`);
  }
  if (!data) throw new ApiProblem('not_found');
  return data as unknown as Row;
}
