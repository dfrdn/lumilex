import { z } from 'zod';
import { optStr, str, type Row } from './common';

/** Named, never `*`: `monthly_salary` is withheld from every JWT, and `select('*')` on `team` is refused. */
export const PERSON_COLUMNS = 'person_id, name, email, role, position, active';

export const personSchema = z.object({
  object: z.literal('person'),
  id: z.string(),
  name: z.string(),
  email: z.string().nullable(),
  role: z.string().nullable(),
  position: z.string().nullable(),
  active: z.boolean(),
});
export type PersonDto = z.infer<typeof personSchema>;

export function toPerson(r: Row): PersonDto {
  return {
    object: 'person',
    id: str(r, 'person_id'),
    name: str(r, 'name'),
    email: optStr(r, 'email'),
    role: optStr(r, 'role'),
    position: optStr(r, 'position'),
    active: r.active === true,
  };
}
