import { z } from 'zod';
import { contentApp, httpsUrl, isoDate, plain } from './common';

/*
 * data/codes/<code>.json: one code, every provision in reading order, each
 * with its history oldest first (scripts/parse-legal-code.ts writes it). The
 * `meta` block is what registers the code: its Library page, its citations
 * and its card on the Apps page come from here, so adding a code is adding a
 * file.
 */

export const CODE_FORMAT = 'lumilex.code/1' as const;

const codeId = z.string().regex(/^[a-z0-9_]+$/, { message: 'may use only lowercase letters, digits and _' }).max(40);
const provisionNumber = z.string().regex(/^\d{1,4}(-?[A-Za-z]{1,2})?$/, { message: 'is not a provision number like 237 or 266-A' });

export const codeMetaSchema = z
  .object({
    id: codeId,
    title: plain(200),
    shortTitle: plain(120),
    instrument: plain(200),
    enactedOn: isoDate.nullable(),
    effectiveOn: isoDate.nullable(),
    unit: z.enum(['article', 'section']),
    edition: plain(300),
    sourceLabel: plain(200),
    sourceUrl: httpsUrl,
    position: z.number().int().min(0).max(10000),
  })
  .strict();

export const codeVersionSchema = z
  .object({
    seq: z.number().int().min(0),
    change: z.enum(['original', 'amended', 'inserted', 'repealed', 'renumbered']),
    number: plain(20).nullable(),
    heading: plain(1000).nullable(),
    /** Null when the wording is not known. Never filled from memory. */
    text: plain(50000).nullable(),
    effectiveOn: isoDate.nullable(),
    instrument: plain(300).nullable(),
    instrumentSection: plain(200).nullable(),
    approvedOn: isoDate.nullable(),
    instrumentUrl: httpsUrl.nullable(),
    note: plain(10000).nullable(),
  })
  .strict();

export const codeProvisionSchema = z
  .object({
    number: provisionNumber,
    formerNumber: plain(20).nullable(),
    heading: plain(1000).nullable(),
    text: plain(50000),
    path: z.array(plain(300)).max(10),
    status: z.enum(['in_force', 'repealed']),
    versions: z.array(codeVersionSchema).min(1).max(100),
  })
  .strict();

export const codeFileSchema = z
  .object({
    $schema: z.string().max(200).optional(),
    format: z.literal(CODE_FORMAT),
    code: codeId,
    /** Where the text was taken from, for the record. */
    provenance: plain(1000),
    meta: codeMetaSchema,
    app: contentApp,
    provisions: z.array(codeProvisionSchema).max(5000),
  })
  .strict();

export type CodeFileShape = z.infer<typeof codeFileSchema>;
