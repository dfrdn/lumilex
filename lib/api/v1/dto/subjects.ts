import { z } from 'zod';
import type { FeatureKey } from '@/lib/firm/feature-shape';
import { day, num, optStr, str, strs, timestamp, type Row } from './common';

/**
 * The subject types the API serves, each from the stored status
 * (`subject_status`), and the practice area that has to be installed for it.
 * People are never served: their records carry TINs and ID numbers.
 */
export const SUBJECT_TYPES = { corporation: 'corporate_secretary', trademark: 'trademarks', case: 'cases' } as const satisfies Record<string, FeatureKey>;
export type SubjectType = keyof typeof SUBJECT_TYPES;
export const SUBJECT_TYPE_NAMES = Object.keys(SUBJECT_TYPES) as SubjectType[];

export const SUBJECT_COLUMNS =
  'subject_id, type, name, lifecycle_status, client_id, client_name, team_person_ids, phase, health, overdue, '
  + 'due_soon, waiting_on_client, next_label, next_due, computed_at';

export const subjectSchema = z.object({
  object: z.literal('subject'),
  id: z.string(),
  type: z.enum(SUBJECT_TYPE_NAMES as [SubjectType, ...SubjectType[]]),
  name: z.string(),
  status: z.string().nullable(),
  client_id: z.string().nullable(),
  client_name: z.string().nullable(),
  team_person_ids: z.array(z.string()),
  phase: z.string().nullable(),
  health: z.string().nullable(),
  overdue: z.number().int(),
  due_soon: z.number().int(),
  waiting_on_client: z.boolean(),
  next: z.object({ label: z.string().nullable(), due: day.nullable() }),
  updated_at: timestamp.nullable(),
});
export type SubjectDto = z.infer<typeof subjectSchema>;

export function toSubject(r: Row): SubjectDto {
  return {
    object: 'subject',
    id: str(r, 'subject_id'),
    type: str(r, 'type') as SubjectType,
    name: str(r, 'name'),
    status: optStr(r, 'lifecycle_status'),
    client_id: optStr(r, 'client_id'),
    client_name: optStr(r, 'client_name'),
    team_person_ids: strs(r, 'team_person_ids'),
    phase: optStr(r, 'phase'),
    health: optStr(r, 'health'),
    overdue: num(r, 'overdue') ?? 0,
    due_soon: num(r, 'due_soon') ?? 0,
    waiting_on_client: r.waiting_on_client === true,
    next: { label: optStr(r, 'next_label'), due: optStr(r, 'next_due') },
    updated_at: optStr(r, 'computed_at'),
  };
}
