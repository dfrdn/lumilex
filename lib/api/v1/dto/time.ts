import { z } from 'zod';
import { day, num, optStr, str, strs, timestamp, type Row } from './common';

export const TIME_COLUMNS =
  'notion_id, date, hours, minutes, task, lawyer_person_id, with_ids, matter_id, client_name, non_billable, billed, created_time, updated_at';

export const timeEntrySchema = z.object({
  object: z.literal('time_entry'),
  id: z.string(),
  date: day.nullable(),
  minutes: z.number().int(),
  description: z.string().nullable(),
  person_id: z.string().nullable(),
  with_person_ids: z.array(z.string()),
  matter_id: z.string().nullable(),
  client_name: z.string().nullable(),
  billable: z.boolean(),
  billed: z.boolean(),
  created_at: timestamp.nullable(),
  updated_at: timestamp.nullable(),
});
export type TimeEntryDto = z.infer<typeof timeEntrySchema>;

export function toTimeEntry(r: Row): TimeEntryDto {
  return {
    object: 'time_entry',
    id: str(r, 'notion_id'),
    date: optStr(r, 'date'),
    minutes: (num(r, 'hours') ?? 0) * 60 + (num(r, 'minutes') ?? 0),
    description: optStr(r, 'task'),
    person_id: optStr(r, 'lawyer_person_id'),
    with_person_ids: strs(r, 'with_ids'),
    matter_id: optStr(r, 'matter_id'),
    client_name: optStr(r, 'client_name'),
    billable: r.non_billable !== true,
    billed: r.billed === true,
    created_at: optStr(r, 'created_time'),
    updated_at: optStr(r, 'updated_at') ?? optStr(r, 'created_time'),
  };
}
