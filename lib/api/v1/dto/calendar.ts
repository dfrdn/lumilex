import { z } from 'zod';
import { isDateOnly } from '@/lib/dates';
import { optStr, str, timestamp, type Row } from './common';

export const HEARING_COLUMNS = 'notion_id, name, date, matter_id, matter_name, type, status';
export const MEETING_COLUMNS = 'notion_id, name, date_start, date_end, matter_id, matter_name, type, location';
export const DEADLINE_COLUMNS = 'notion_id, name, external_due_date, matter_id, matter_name, type, status';

export const CALENDAR_KINDS = ['hearing', 'meeting', 'deadline'] as const;

export const calendarItemSchema = z.object({
  object: z.literal('calendar_item'),
  kind: z.enum(CALENDAR_KINDS),
  id: z.string(),
  title: z.string(),
  matter_id: z.string().nullable(),
  matter_name: z.string().nullable(),
  starts_at: timestamp.describe('ISO 8601; an all-day item starts at Manila midnight'),
  ends_at: timestamp.nullable(),
  all_day: z.boolean(),
  type: z.string().nullable(),
  status: z.string().nullable(),
});
export type CalendarItemDto = z.infer<typeof calendarItemSchema>;

export function hearingItem(r: Row): CalendarItemDto {
  const at = str(r, 'date');
  return {
    object: 'calendar_item', kind: 'hearing', id: str(r, 'notion_id'), title: str(r, 'name'),
    matter_id: optStr(r, 'matter_id'), matter_name: optStr(r, 'matter_name'),
    starts_at: at, ends_at: null, all_day: !!at && isDateOnly(at), type: optStr(r, 'type'), status: optStr(r, 'status'),
  };
}

export function meetingItem(r: Row): CalendarItemDto {
  const at = str(r, 'date_start');
  return {
    object: 'calendar_item', kind: 'meeting', id: str(r, 'notion_id'), title: str(r, 'name'),
    matter_id: optStr(r, 'matter_id'), matter_name: optStr(r, 'matter_name'),
    starts_at: at, ends_at: optStr(r, 'date_end'), all_day: !!at && isDateOnly(at), type: optStr(r, 'type'), status: null,
  };
}

export function deadlineItem(r: Row): CalendarItemDto {
  return {
    object: 'calendar_item', kind: 'deadline', id: str(r, 'notion_id'), title: str(r, 'name'),
    matter_id: optStr(r, 'matter_id'), matter_name: optStr(r, 'matter_name'),
    starts_at: `${str(r, 'external_due_date')}T00:00:00+08:00`, ends_at: null, all_day: true,
    type: optStr(r, 'type'), status: optStr(r, 'status'),
  };
}
