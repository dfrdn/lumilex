import type { z } from 'zod';
import type { codeFileSchema, codeProvisionSchema, codeVersionSchema } from '@/lib/content/schema/code';

/**
 * The file a parse writes and the import reads: data/codes/<code>.json. One
 * code, its `meta` (which registers it), and every provision in reading
 * order, each with its history oldest first. Committed, so a re-import is
 * reproducible without the source PDFs. The shape is lib/content/schema/code.ts.
 */
export type CodeFile = z.infer<typeof codeFileSchema>;
export type CodeFileProvision = z.infer<typeof codeProvisionSchema>;
export type CodeFileVersion = z.infer<typeof codeVersionSchema>;
