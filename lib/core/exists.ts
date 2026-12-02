import type { SupabaseClient } from '@supabase/supabase-js';
import type { Scope } from '@/lib/apps/scopes';
import type { EventObject } from '@/lib/events/catalog';
import { requireScope, type CoreContext } from './context';

/*
 * Which records a caller can read, by id and nothing else
 * (docs/rfcs/0001-implementation-spec.md, E3 and F3). The webhook visibility
 * filter asks this through an app's own principal client, so an event is
 * never sent about a record the app could not open through the API.
 */

export const RECORD_SOURCE: Record<EventObject, { table: string; key: string; integer?: boolean; scope: Scope }> = {
  matter: { table: 'matters', key: 'notion_id', scope: 'matters:read' },
  client: { table: 'clients', key: 'notion_id', scope: 'clients:read' },
  deliverable: { table: 'deliverables', key: 'notion_id', scope: 'deliverables:read' },
  task: { table: 'tasks', key: 'notion_id', scope: 'tasks:read' },
  hearing: { table: 'hearings', key: 'notion_id', scope: 'calendar:read' },
  meeting: { table: 'meetings', key: 'notion_id', scope: 'calendar:read' },
  time_entry: { table: 'dtr', key: 'notion_id', scope: 'time:read' },
  invoice: { table: 'invoices', key: 'id', integer: true, scope: 'invoices:read' },
  payment: { table: 'invoice_payments', key: 'id', integer: true, scope: 'invoices:read' },
  file: { table: 'files', key: 'notion_id', scope: 'files:read' },
  subject: { table: 'subject_status', key: 'subject_id', scope: 'subjects:read' },
};

const BATCH = 100;

export function isRecordType(value: string): value is EventObject {
  return Object.prototype.hasOwnProperty.call(RECORD_SOURCE, value);
}

/** Of `ids`, the ones `db` can read, in batches of a hundred. No scope check: the caller makes its own. */
export async function readableIds(db: SupabaseClient, type: EventObject, ids: Iterable<string>): Promise<Set<string>> {
  const source = RECORD_SOURCE[type];
  const wanted = [...new Set(ids)].filter((id) => !source.integer || /^\d{1,18}$/.test(id));
  const seen = new Set<string>();
  for (let i = 0; i < wanted.length; i += BATCH) {
    const { data, error } = await db.from(source.table).select(source.key).in(source.key, wanted.slice(i, i + BATCH));
    if (error) throw new Error(`visibility read of ${source.table} failed: ${error.message}`);
    for (const row of (data ?? []) as unknown as Record<string, unknown>[]) seen.add(String(row[source.key]));
  }
  return seen;
}

/** Of `ids` of one kind of record, the ones the caller can read; it needs that kind's read scope. */
export function exists(ctx: CoreContext, type: EventObject, ids: Iterable<string>): Promise<Set<string>> {
  requireScope(ctx, RECORD_SOURCE[type].scope);
  return readableIds(ctx.db, type, ids);
}
