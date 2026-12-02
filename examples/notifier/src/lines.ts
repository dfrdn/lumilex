/*
 * The one line the notifier posts for each event it handles. Pure. The line
 * names a record the app read through the API under its own access, so it
 * never says more than the app was allowed to see.
 */

export const HANDLED = ['hearing.scheduled', 'hearing.rescheduled', 'deliverable.filed'] as const;
export type HandledType = (typeof HANDLED)[number];

export function isHandled(type: string): type is HandledType {
  return (HANDLED as readonly string[]).includes(type);
}

/** The webhook body, as much of it as this service reads. */
export interface Envelope {
  id: string;
  type: string;
  data: { object: string; id: string; matter_id: string | null };
}

export interface CalendarItem {
  kind: string;
  id: string;
  title: string;
  matter_name: string | null;
  starts_at: string;
  all_day: boolean;
}

export interface Deliverable {
  id: string;
  name: string;
  matter_name: string | null;
  status: string | null;
}

const ZONE = 'Asia/Manila';

/** YYYY-MM-DD in Manila, `days` from `at`. */
export function manilaDay(at: Date, days = 0): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: ZONE }).format(new Date(at.getTime() + days * 86_400_000));
}

function when(item: CalendarItem): string {
  return new Intl.DateTimeFormat('en-PH', {
    timeZone: ZONE,
    dateStyle: 'medium',
    ...(item.all_day ? {} : { timeStyle: 'short' }),
  }).format(new Date(item.starts_at));
}

const on = (matter: string | null) => (matter ? ` (${matter})` : '');

export function hearingLine(type: 'hearing.scheduled' | 'hearing.rescheduled', item: CalendarItem | null, matterName: string | null): string {
  const verb = type === 'hearing.scheduled' ? 'Hearing set' : 'Hearing moved';
  if (!item) return `${verb}${on(matterName)}. Open Lumilex for the date.`;
  return `${verb}: ${item.title}${on(item.matter_name)}, ${when(item)}`;
}

export function filedLine(deliverable: Deliverable): string {
  return `Filed: ${deliverable.name}${on(deliverable.matter_name)}${deliverable.status ? ` — ${deliverable.status}` : ''}`;
}
