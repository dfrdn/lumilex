import { z } from 'zod';
import { day, optStr, str, timestamp, updatedAt, type Row } from './common';

export const FILE_COLUMNS =
  'notion_id, name, matter_id, matter_name, origin, deliverable_id, date_received, date_sent_filed, document_date, '
  + 'file_urls, created_time, notion_last_edited_at';

export interface FileAttachment {
  name: string;
  path: string | null;
}

/** The documents a `files` row holds, from its `file_urls` jsonb (a legacy row may hold a JSON string). */
export function attachmentsOf(r: Row): FileAttachment[] {
  let raw: unknown = r.file_urls;
  if (typeof raw === 'string') {
    try { raw = JSON.parse(raw); } catch { raw = []; }
  }
  if (!Array.isArray(raw)) return [];
  return raw.map((e) => {
    const entry = (e ?? {}) as Record<string, unknown>;
    return {
      name: typeof entry.name === 'string' ? entry.name : 'file',
      path: typeof entry.path === 'string' && entry.path ? entry.path : null,
    };
  });
}

export const fileSchema = z.object({
  object: z.literal('file'),
  id: z.string(),
  name: z.string(),
  matter_id: z.string().nullable(),
  matter_name: z.string().nullable(),
  origin: z.string().nullable(),
  deliverable_id: z.string().nullable(),
  received_on: day.nullable(),
  sent_or_filed_on: day.nullable(),
  document_date: day.nullable(),
  attachments: z.array(z.object({ index: z.number().int(), name: z.string(), downloadable: z.boolean() })),
  created_at: timestamp.nullable(),
  updated_at: timestamp.nullable(),
});
export type FileDto = z.infer<typeof fileSchema>;

/** File metadata only: names and dates, never a storage path. */
export function toFile(r: Row): FileDto {
  return {
    object: 'file',
    id: str(r, 'notion_id'),
    name: str(r, 'name'),
    matter_id: optStr(r, 'matter_id'),
    matter_name: optStr(r, 'matter_name'),
    origin: optStr(r, 'origin'),
    deliverable_id: optStr(r, 'deliverable_id'),
    received_on: optStr(r, 'date_received'),
    sent_or_filed_on: optStr(r, 'date_sent_filed'),
    document_date: optStr(r, 'document_date'),
    attachments: attachmentsOf(r).map((a, index) => ({ index, name: a.name, downloadable: a.path !== null })),
    created_at: optStr(r, 'created_time'),
    updated_at: updatedAt(r),
  };
}

export const uploadCreateSchema = z.object({
  matter_id: z.string().min(1).max(200),
  name: z.string().trim().min(1).max(200),
  size: z.number().int().min(1).max(100 * 1024 * 1024),
  content_type: z.string().max(200).optional(),
}).strict();

export const uploadSchema = z.object({
  object: z.literal('upload'),
  id: z.string(),
  upload_url: z.string(),
  storage_path: z.string(),
  expires_in: z.number().int(),
});

export const uploadCompleteSchema = z.object({
  matter_id: z.string().min(1).max(200),
  name: z.string().trim().min(1).max(200),
  storage_path: z.string().min(1).max(600),
}).strict();
