import { z } from 'zod';
import { num, optStr, str, timestamp, updatedAt, type Row } from './common';

export const CLIENT_COLUMNS = 'notion_id, name, client_code, status, contact_email, phone_number, created_time, notion_last_edited_at';

export const clientSchema = z.object({
  object: z.literal('client'),
  id: z.string(),
  name: z.string(),
  code: z.number().int().nullable(),
  status: z.string().nullable(),
  contact_email: z.string().nullable(),
  phone_number: z.string().nullable(),
  created_at: timestamp.nullable(),
  updated_at: timestamp.nullable(),
});
export type ClientDto = z.infer<typeof clientSchema>;

export function toClient(r: Row): ClientDto {
  return {
    object: 'client',
    id: str(r, 'notion_id'),
    name: str(r, 'name'),
    code: num(r, 'client_code'),
    status: optStr(r, 'status'),
    contact_email: optStr(r, 'contact_email'),
    phone_number: optStr(r, 'phone_number'),
    created_at: optStr(r, 'created_time'),
    updated_at: updatedAt(r),
  };
}
