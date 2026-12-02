import { z } from 'zod';
import { utcCalendarDay } from '@/lib/dates';

/*
 * Shared pieces of the content formats (data/rule-sets, data/codes,
 * data/rules-of-court). Content is plain text: it reaches pages, prompts and
 * calendars, so no field may carry markup, and every string is bounded.
 */

const TAG = /<\/?[a-z!?][^>]*>?/i;

/** A bounded plain-text string: no HTML tags. */
export function plain(max: number) {
  return z
    .string()
    .max(max)
    .refine((s) => !TAG.test(s), { message: 'must be plain text, without HTML tags' });
}

/** A calendar day, YYYY-MM-DD, that exists. */
export const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, { message: 'must be a date written YYYY-MM-DD' })
  .refine((s) => {
    const d = new Date(`${s}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && utcCalendarDay(d) === s;
  }, { message: 'is not a real date' });

/** An https link to where a text was taken from. */
export const httpsUrl = z
  .string()
  .max(500)
  .regex(/^https:\/\/[^\s<>"]+$/, { message: 'must be an https:// link' });

/** How an app for a piece of content shows on the Apps page. */
export const contentApp = z
  .object({
    /** The app id, kebab-case: 'labor-code'. */
    id: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, { message: 'must be kebab-case' }).max(60),
    /** Its name on the Apps page. */
    name: plain(80),
    /** What it is, in one or two sentences. */
    description: plain(300),
  })
  .strict();

export type ContentAppBlock = z.infer<typeof contentApp>;
