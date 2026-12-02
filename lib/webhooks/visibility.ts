import type { SupabaseClient } from '@supabase/supabase-js';
import { EVENT_TYPES, PING_EVENT, isEventType, type EventObject } from '@/lib/events/catalog';
import { scopeCovers } from '@/lib/apps/scopes';
import { isRecordType, readableIds } from '@/lib/core/exists';

/*
 * Whether an app may read the records its events are about
 * (docs/rfcs/0001-implementation-spec.md, E3). An event is only ever sent to,
 * or listed for, an app that can read the record through its own service
 * account under RLS — so a lawyer-level app is not told that a matter it is
 * not on exists, any more than the API would tell it. The check is a read,
 * through the app's own client, of the record's key and nothing else
 * (`readableIds`, lib/core/exists.ts).
 */

/**
 * Of `refs`, the ones `db` (an app's principal client) can read, as
 * `${object}:${id}`. A kind of record with no source is never visible.
 */
export async function visibleRecords(db: SupabaseClient, refs: { object: string; id: string }[]): Promise<Set<string>> {
  const byObject = new Map<EventObject, Set<string>>();
  for (const r of refs) {
    if (!isRecordType(r.object)) continue;
    if (!byObject.has(r.object)) byObject.set(r.object, new Set());
    byObject.get(r.object)!.add(r.id);
  }
  const seen = new Set<string>();
  for (const [object, ids] of byObject) {
    for (const id of await readableIds(db, object, ids)) seen.add(`${object}:${id}`);
  }
  return seen;
}

/**
 * Of an endpoint's delivery log, the rows the viewer may see: a test ping,
 * or an event about a record `db` can read — the same rule a delivery and the
 * pull feed pass, so the log never tells an app (or a person) that a record
 * it cannot open exists, even as a row marked "not sent". With `scopes` (an
 * API key's), an event whose read scope the key lacks is dropped too.
 */
export async function visibleDeliveries<R extends { eventType: string; resourceType: string; resourceId: string }>(
  db: SupabaseClient,
  rows: R[],
  scopes: readonly string[] | null,
): Promise<R[]> {
  const candidates = rows.filter((r) => r.eventType === PING_EVENT
    || (isEventType(r.eventType) && (scopes === null || scopeCovers(scopes, EVENT_TYPES[r.eventType]))));
  const needsRead = candidates.filter((r) => r.eventType !== PING_EVENT);
  const visible = needsRead.length > 0
    ? await visibleRecords(db, needsRead.map((r) => ({ object: r.resourceType, id: r.resourceId })))
    : new Set<string>();
  return candidates.filter((r) => r.eventType === PING_EVENT || visible.has(`${r.resourceType}:${r.resourceId}`));
}
