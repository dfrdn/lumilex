import { z } from 'zod';
import { TASK_STATUSES, type TaskStatus } from '@/lib/task-status';
import { isCalendarDay } from '@/lib/dates';
import { day, optStr, str, strs, timestamp, updatedAt, type Row } from './common';

export const TASK_COLUMNS =
  'notion_id, name, matter_id, matter_name, status, priority, due_date, done, assignee_ids, subject_id, created_time, notion_last_edited_at';

const taskStatus = z.enum(TASK_STATUSES as unknown as [TaskStatus, ...TaskStatus[]]);

export const taskSchema = z.object({
  object: z.literal('task'),
  id: z.string(),
  name: z.string(),
  matter_id: z.string().nullable(),
  matter_name: z.string().nullable(),
  status: taskStatus.nullable(),
  done: z.boolean(),
  priority: z.string().nullable(),
  due_date: day.nullable(),
  assignee_ids: z.array(z.string()),
  subject_id: z.string().nullable(),
  created_at: timestamp.nullable(),
  updated_at: timestamp.nullable(),
});
export type TaskDto = z.infer<typeof taskSchema>;

export function toTask(r: Row): TaskDto {
  const status = optStr(r, 'status');
  return {
    object: 'task',
    id: str(r, 'notion_id'),
    name: str(r, 'name'),
    matter_id: optStr(r, 'matter_id'),
    matter_name: optStr(r, 'matter_name'),
    status: (TASK_STATUSES as readonly string[]).includes(status ?? '') ? (status as TaskStatus) : null,
    done: r.done === true,
    priority: optStr(r, 'priority'),
    due_date: optStr(r, 'due_date'),
    assignee_ids: strs(r, 'assignee_ids'),
    subject_id: optStr(r, 'subject_id'),
    created_at: optStr(r, 'created_time'),
    updated_at: updatedAt(r),
  };
}

const date = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/, 'YYYY-MM-DD').refine(isCalendarDay, 'not a calendar day');

export const taskCreateSchema = z.object({
  name: z.string().trim().min(1).max(300),
  matter_id: z.string().min(1).max(200),
  due_date: date.nullable().optional(),
  priority: z.string().max(40).optional(),
  assignee_ids: z.array(z.string().min(1).max(200)).max(20).optional(),
  status: taskStatus.optional(),
}).strict();

export const taskUpdateSchema = z.object({
  name: z.string().trim().min(1).max(300).optional(),
  due_date: date.nullable().optional(),
  priority: z.string().max(40).optional(),
  assignee_ids: z.array(z.string().min(1).max(200)).max(20).optional(),
  status: taskStatus.optional(),
}).strict().refine((b) => Object.keys(b).length > 0, 'Change at least one field');
