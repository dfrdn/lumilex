import { z } from 'zod';
import { day, optStr, str, strs, timestamp, updatedAt, type Row } from './common';

export const MATTER_COLUMNS =
  'notion_id, name, matter_code, client_id, client_name, type, status, team_person_ids, is_case, case_title, '
  + 'case_number, court, parent_matter_id, date, created_time, notion_last_edited_at';

export const matterSchema = z.object({
  object: z.literal('matter'),
  id: z.string(),
  name: z.string(),
  code: z.string().nullable(),
  client_id: z.string().nullable(),
  client_name: z.string().nullable(),
  type: z.string().nullable(),
  status: z.string().nullable(),
  team_person_ids: z.array(z.string()),
  is_case: z.boolean(),
  case_title: z.string().nullable(),
  case_number: z.string().nullable(),
  court: z.string().nullable(),
  parent_matter_id: z.string().nullable(),
  opened_on: day.nullable(),
  created_at: timestamp.nullable(),
  updated_at: timestamp.nullable(),
});
export type MatterDto = z.infer<typeof matterSchema>;

export function toMatter(r: Row): MatterDto {
  return {
    object: 'matter',
    id: str(r, 'notion_id'),
    name: str(r, 'name'),
    code: optStr(r, 'matter_code'),
    client_id: optStr(r, 'client_id'),
    client_name: optStr(r, 'client_name'),
    type: optStr(r, 'type'),
    status: optStr(r, 'status'),
    team_person_ids: strs(r, 'team_person_ids'),
    is_case: r.is_case === true,
    case_title: optStr(r, 'case_title'),
    case_number: optStr(r, 'case_number'),
    court: optStr(r, 'court'),
    parent_matter_id: optStr(r, 'parent_matter_id'),
    opened_on: optStr(r, 'date'),
    created_at: optStr(r, 'created_time'),
    updated_at: updatedAt(r),
  };
}
