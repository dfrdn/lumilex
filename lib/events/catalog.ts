import { z } from 'zod';
import type { Scope } from '@/lib/apps/scopes';

/*
 * The events an app may be told about (docs/rfcs/0001-implementation-spec.md,
 * 0.3). Pure and client-safe. Each names the read scope a subscriber needs,
 * the kind of record it is about, and the fields its `changed` may name.
 *
 * The events themselves are written by triggers
 * (20261202_app_event_triggers.sql); catalog.test.ts holds that file and this
 * list equal, both ways. A payload carries ids and the names of the fields
 * that changed, with from/to only for statuses: never free text, names or
 * amounts. An app reads the record itself, through the API, if it needs more,
 * and that read is under its own access like any other.
 *
 * `ping` is not subscribable: it is what the test button sends.
 */

export const EVENT_OBJECTS = [
  'matter', 'client', 'deliverable', 'task', 'hearing', 'meeting', 'time_entry', 'invoice', 'payment', 'file', 'subject',
] as const;
export type EventObject = (typeof EVENT_OBJECTS)[number];

export interface EventDefinition {
  scope: Scope;
  object: EventObject;
  summary: string;
  /** The fields `changed` may name. Statuses carry from/to; the rest only say they changed. */
  changed: readonly string[];
}

export const EVENT_CATALOG = {
  'matter.created': { scope: 'matters:read', object: 'matter', summary: 'A matter was opened', changed: [] },
  'matter.status_changed': { scope: 'matters:read', object: 'matter', summary: 'A matter’s status changed', changed: ['status'] },
  'client.created': { scope: 'clients:read', object: 'client', summary: 'A client was added', changed: [] },
  'deliverable.created': { scope: 'deliverables:read', object: 'deliverable', summary: 'A deliverable was started', changed: [] },
  'deliverable.status_changed': {
    scope: 'deliverables:read', object: 'deliverable', summary: 'A deliverable moved to another status', changed: ['status'],
  },
  'deliverable.assigned': {
    scope: 'deliverables:read', object: 'deliverable', summary: 'Who a deliverable is with changed', changed: ['currently_with_ids'],
  },
  'deliverable.filed': {
    scope: 'deliverables:read', object: 'deliverable', summary: 'A deliverable was filed, sent out or acknowledged', changed: ['status'],
  },
  'task.created': { scope: 'tasks:read', object: 'task', summary: 'A task was created', changed: [] },
  'task.assigned': { scope: 'tasks:read', object: 'task', summary: 'Who a task is assigned to changed', changed: ['assignee_ids'] },
  'task.completed': { scope: 'tasks:read', object: 'task', summary: 'A task was marked done', changed: ['status'] },
  'hearing.scheduled': { scope: 'calendar:read', object: 'hearing', summary: 'A hearing was set', changed: [] },
  'hearing.rescheduled': { scope: 'calendar:read', object: 'hearing', summary: 'A hearing’s date or time changed', changed: ['date'] },
  'hearing.cancelled': { scope: 'calendar:read', object: 'hearing', summary: 'A hearing was cancelled', changed: ['status'] },
  'meeting.scheduled': { scope: 'calendar:read', object: 'meeting', summary: 'A meeting was set', changed: [] },
  'time_entry.created': { scope: 'time:read', object: 'time_entry', summary: 'Time was recorded', changed: [] },
  'invoice.sent': { scope: 'invoices:read', object: 'invoice', summary: 'An invoice was sent', changed: ['status'] },
  'payment.recorded': { scope: 'invoices:read', object: 'payment', summary: 'A payment was recorded against an invoice', changed: [] },
  'file.uploaded': { scope: 'files:read', object: 'file', summary: 'A file was added', changed: [] },
  'subject.status_changed': {
    scope: 'subjects:read', object: 'subject', summary: 'A company’s or mark’s stored status changed',
    changed: ['lifecycle_status', 'phase', 'health'],
  },
} as const satisfies Record<string, EventDefinition>;

export type EventType = keyof typeof EVENT_CATALOG;

export const EVENT_TYPE_NAMES = Object.keys(EVENT_CATALOG) as EventType[];

/** The read scope each event needs. */
export const EVENT_TYPES: Record<EventType, Scope> = Object.fromEntries(
  EVENT_TYPE_NAMES.map((t) => [t, EVENT_CATALOG[t].scope]),
) as Record<EventType, Scope>;

export function isEventType(value: string): value is EventType {
  return Object.prototype.hasOwnProperty.call(EVENT_CATALOG, value);
}

/** What the test button sends. Never stored in a subscription. */
export const PING_EVENT = 'ping';

/**
 * Lifecycle events (0.3): about the app itself, sent only to the installation
 * they concern (`app_events.installation_id`), to every endpoint of it that is
 * on, whatever events it asked for. Never subscribable, never in the pull feed.
 *
 *   app.reconsent_required  its maker's manifest asks for more than a partner
 *                           approved; it keeps the old grant until one approves
 *   app.uninstalled         it was removed: sent once, best effort, as its
 *                           access is being stopped
 *   app.suspended           a trusted catalog revoked the version it runs, and
 *                           the instance suspended it: its tokens are refused
 *                           until the firm removes it (phase 3)
 */
export const LIFECYCLE_EVENTS = ['app.reconsent_required', 'app.uninstalled', 'app.suspended'] as const;
export type LifecycleEvent = (typeof LIFECYCLE_EVENTS)[number];

export function isLifecycleEvent(value: string): value is LifecycleEvent {
  return (LIFECYCLE_EVENTS as readonly string[]).includes(value);
}

/**
 * Directed events (0.3): the answer to something the app itself did, sent only
 * to that installation's endpoints that are on, like a lifecycle event, and
 * never in the pull feed.
 *
 *   proposal.decided  a person accepted or dismissed a suggestion the app's
 *                     agent filed; `changed.status` is pending → confirmed or
 *                     dismissed. It names the suggestion and its matter, never
 *                     who decided.
 */
export const DIRECTED_EVENTS = {
  'proposal.decided': { object: 'proposal', changed: ['status'] },
} as const satisfies Record<string, { object: string; changed: readonly string[] }>;
export type DirectedEvent = keyof typeof DIRECTED_EVENTS;
export const DIRECTED_EVENT_NAMES = Object.keys(DIRECTED_EVENTS) as DirectedEvent[];

export function isDirectedEvent(value: string): value is DirectedEvent {
  return Object.prototype.hasOwnProperty.call(DIRECTED_EVENTS, value);
}

/**
 * Events sent with no read scope and no visibility check: a ping, news about
 * the app itself, or the answer to a suggestion it filed. Each goes only to the
 * installation it names.
 */
export function isRecordlessEvent(value: string): boolean {
  return value === PING_EVENT || isLifecycleEvent(value) || isDirectedEvent(value);
}

/** Events tried once: a failed one is not retried. */
export function isSentOnce(value: string): boolean {
  return value === PING_EVENT || value === 'app.uninstalled' || value === 'app.suspended';
}

/** The record a record belongs to, where the event names one (a payment's invoice). */
export const EVENT_PARENT: Partial<Record<EventObject, EventObject>> = { payment: 'invoice' };

export const ACTOR_TYPES = ['human', 'app', 'agent', 'system'] as const;
export type ActorType = (typeof ACTOR_TYPES)[number];

const changeSchema = z.object({ from: z.string().nullable().optional(), to: z.string().nullable().optional() }).strict();

/**
 * The body of every delivery and every item of the pull feed (Standard
 * Webhooks: the `webhook-id` header carries the delivery id, the body the
 * event id). The actor is a kind, never a person.
 */
export const eventEnvelopeSchema = z.object({
  id: z.string().regex(/^evt_[0-9a-f-]{36}$/),
  type: z.union([
    z.enum(EVENT_TYPE_NAMES as [EventType, ...EventType[]]), z.enum(LIFECYCLE_EVENTS),
    z.enum(DIRECTED_EVENT_NAMES as [DirectedEvent, ...DirectedEvent[]]), z.literal(PING_EVENT),
  ]),
  version: z.literal(1),
  occurred_at: z.string(),
  installation: z.object({ id: z.string() }),
  actor: z.object({ type: z.enum(ACTOR_TYPES) }),
  data: z.object({
    object: z.string(),
    id: z.string(),
    matter_id: z.string().nullable(),
    parent: z.object({ object: z.string(), id: z.string() }).optional(),
    changed: z.record(z.string(), changeSchema),
  }),
});

export type EventEnvelope = z.infer<typeof eventEnvelopeSchema>;

/** An `app_events` row as the envelope builder reads it. */
export interface EventRow {
  event_id: string;
  type: string;
  resource_type: string;
  resource_id: string;
  matter_id: string | null;
  parent_id: string | null;
  changed: Record<string, unknown> | null;
  actor_type: string;
  occurred_at: string;
}

/** Keep only the field names the catalog lets this event carry, and only from/to strings. */
function cleanChanged(type: string, changed: Record<string, unknown> | null): Record<string, { from?: string | null; to?: string | null }> {
  const allowed: readonly string[] = isEventType(type)
    ? EVENT_CATALOG[type].changed
    : isDirectedEvent(type) ? DIRECTED_EVENTS[type].changed : [];
  const out: Record<string, { from?: string | null; to?: string | null }> = {};
  for (const field of allowed) {
    const v = changed?.[field];
    if (!v || typeof v !== 'object') continue;
    const c = v as Record<string, unknown>;
    const entry: { from?: string | null; to?: string | null } = {};
    if ('from' in c) entry.from = typeof c.from === 'string' ? c.from : null;
    if ('to' in c) entry.to = typeof c.to === 'string' ? c.to : null;
    out[field] = entry;
  }
  return out;
}

export function buildEnvelope(row: EventRow, installationId: string): EventEnvelope {
  const object = row.resource_type;
  const parentObject = (EVENT_PARENT as Record<string, string | undefined>)[object];
  const actor = (ACTOR_TYPES as readonly string[]).includes(row.actor_type) ? (row.actor_type as ActorType) : 'system';
  return {
    id: `evt_${row.event_id}`,
    type: row.type as EventEnvelope['type'],
    version: 1,
    occurred_at: new Date(row.occurred_at).toISOString(),
    installation: { id: installationId },
    actor: { type: actor },
    data: {
      object,
      id: row.resource_id,
      matter_id: row.matter_id ?? null,
      ...(parentObject && row.parent_id ? { parent: { object: parentObject, id: row.parent_id } } : {}),
      changed: cleanChanged(row.type, row.changed),
    },
  };
}
