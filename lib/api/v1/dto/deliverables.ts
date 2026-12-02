import { z } from 'zod';
import { DELIVERABLE_STATUSES, isClosed, isFinalized, isHandedOff, type DeliverableStatus } from '@/lib/deliverable-status';
import { day, optStr, str, strs, timestamp, updatedAt, type Row } from './common';

export const DELIVERABLE_COLUMNS =
  'notion_id, name, matter_id, matter_name, type, subtype, status, priority, external_due_date, date_done, '
  + 'drafter_ids, reviewer_ids, currently_with_ids, subject_id, created_time, notion_last_edited_at';

export const deliverableSchema = z.object({
  object: z.literal('deliverable'),
  id: z.string(),
  name: z.string(),
  matter_id: z.string().nullable(),
  matter_name: z.string().nullable(),
  type: z.string().nullable(),
  subtype: z.string().nullable(),
  status: z.enum(DELIVERABLE_STATUSES as unknown as [DeliverableStatus, ...DeliverableStatus[]]).nullable(),
  is_finalized: z.boolean(),
  is_closed: z.boolean(),
  is_handed_off: z.boolean(),
  priority: z.string().nullable(),
  due_date: day.nullable(),
  done_on: day.nullable(),
  drafter_ids: z.array(z.string()),
  reviewer_ids: z.array(z.string()),
  currently_with_ids: z.array(z.string()),
  subject_id: z.string().nullable(),
  created_at: timestamp.nullable(),
  updated_at: timestamp.nullable(),
});
export type DeliverableDto = z.infer<typeof deliverableSchema>;

export function toDeliverable(r: Row): DeliverableDto {
  const status = optStr(r, 'status');
  return {
    object: 'deliverable',
    id: str(r, 'notion_id'),
    name: str(r, 'name'),
    matter_id: optStr(r, 'matter_id'),
    matter_name: optStr(r, 'matter_name'),
    type: optStr(r, 'type'),
    subtype: optStr(r, 'subtype'),
    status: (DELIVERABLE_STATUSES as readonly string[]).includes(status ?? '') ? (status as DeliverableStatus) : null,
    is_finalized: isFinalized(status),
    is_closed: isClosed(status),
    is_handed_off: isHandedOff(status),
    priority: optStr(r, 'priority'),
    due_date: optStr(r, 'external_due_date'),
    done_on: optStr(r, 'date_done'),
    drafter_ids: strs(r, 'drafter_ids'),
    reviewer_ids: strs(r, 'reviewer_ids'),
    currently_with_ids: strs(r, 'currently_with_ids'),
    subject_id: optStr(r, 'subject_id'),
    created_at: optStr(r, 'created_time'),
    updated_at: updatedAt(r),
  };
}
