import { z } from 'zod';
import { contentApp, plain } from './common';

/*
 * data/rules-of-court/sections.json: the Rules of Civil and Criminal
 * Procedure and the Rules on Evidence, as scripts/parse-rules-of-court.ts
 * extracts them from the Supreme Court's publications. Each section is plain
 * text; the Library renders it.
 */

export const RULES_OF_COURT_FORMAT = 'lumilex.rules-of-court/1' as const;

const source = z.enum(['civil', 'criminal', 'evidence']);

export const ruleHeaderSchema = z
  .object({
    source,
    part: plain(300).nullable(),
    rule: z.number().int().min(1).max(200),
    title: plain(300),
    sectionCount: z.number().int().min(0).max(500),
  })
  .strict();

export const ruleSectionSchema = z
  .object({
    source,
    part: plain(300).nullable(),
    rule: z.number().int().min(1).max(200),
    ruleTitle: plain(300),
    heading: plain(300).nullable(),
    section: z.number().int().min(1).max(500),
    title: plain(500),
    text: plain(50000),
  })
  .strict();

export const rulesOfCourtFileSchema = z
  .object({
    $schema: z.string().max(200).optional(),
    format: z.literal(RULES_OF_COURT_FORMAT),
    app: contentApp,
    rules: z.array(ruleHeaderSchema).max(500),
    sections: z.array(ruleSectionSchema).max(5000),
  })
  .strict();

export type RulesOfCourtFile = z.infer<typeof rulesOfCourtFileSchema>;
