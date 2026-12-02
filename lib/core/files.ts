import { randomUUID } from 'node:crypto';
import { ApiProblem } from '@/lib/api/v1/problem';
import type { Page, PageRequest } from '@/lib/api/v1/paging';
import type { Row } from '@/lib/api/v1/dto/common';
import { FILE_COLUMNS, attachmentsOf, toFile, type FileDto } from '@/lib/api/v1/dto/files';
import { UPLOAD_BUCKET, UPLOAD_ID, UPLOAD_URL_SECONDS, safeObjectName, uploadPrefix } from '@/lib/api/v1/uploads';
import { firmStoragePath } from '@/lib/tenancy/service-db';
import { checkPathUnder, isPathUnder } from '@/lib/storage/upload-path';
import { signStoragePaths } from '@/lib/storage-sign';
import { verifyStorageObjects } from '@/lib/storage-verify';
import { manilaToday } from '@/lib/dates';
import { mintId } from '@/lib/ids';
import { recordAudit } from './audit';
import { requireScope, type CoreContext } from './context';
import { getOne, listPage } from './queries';
import { firmStorage } from './storage';

/*
 * Files: their details, a document by a link that works for a minute, and
 * the two-phase upload. The row is always read through `ctx.db` first, so RLS
 * decides whether there is anything to sign or attach to; Storage itself is
 * reached only through `firmStorage`, and only for a path under this firm's
 * prefix.
 */

/** How long a download link works. */
export const DOWNLOAD_URL_SECONDS = 60;

export interface FileListQuery {
  matter_id?: string;
}

export function listFiles(ctx: CoreContext, page: PageRequest, query: FileListQuery = {}): Promise<Page<FileDto>> {
  requireScope(ctx, 'files:read');
  return listPage(ctx.db, page, {
    table: 'files', columns: FILE_COLUMNS, key: 'notion_id', toDto: toFile, updatedSince: 'edited',
    filter: (q) => (query.matter_id ? q.eq('matter_id', query.matter_id) : q),
  });
}

export async function getFile(ctx: CoreContext, id: string): Promise<FileDto> {
  requireScope(ctx, 'files:read');
  return toFile(await getOne(ctx.db, 'files', FILE_COLUMNS, 'notion_id', id));
}

/**
 * A one-minute link to one of a file's documents. Nothing is signed for a row
 * the caller cannot read, or for a path outside the firm's prefix. Each
 * download is audited (`files.downloaded`).
 */
export async function fileDownloadUrl(ctx: CoreContext, id: string, attachment = 0): Promise<string> {
  requireScope(ctx, 'files:content');
  const row = await getOne(ctx.db, 'files', 'notion_id, name, file_urls', 'notion_id', id);
  const item = attachmentsOf(row)[attachment];
  if (!item?.path || !isPathUnder(item.path, firmStoragePath(ctx.firmId, ''))) throw new ApiProblem('not_found');
  const signed = await signStoragePaths(firmStorage(ctx.firmId), UPLOAD_BUCKET, [item.path], DOWNLOAD_URL_SECONDS, {
    download: item.name,
  });
  const url = signed.get(item.path);
  if (!url) throw new ApiProblem('not_found');
  recordAudit(ctx, {
    entityType: 'File', entityId: id, entityName: (row.name as string | null) ?? undefined,
    action: 'files.downloaded', newValue: item.name,
  });
  return url;
}

/**
 * Where an upload goes is keyed on the installation that asked for it, so an
 * app can only ever complete an upload to a path it was given. Staff uploads
 * keep their own two-phase routes; this pair is for apps.
 */
function uploadingInstallation(ctx: CoreContext): string {
  if (ctx.actor.kind !== 'app') throw new Error('lib/core uploads are for apps; staff uploads have their own routes');
  return ctx.actor.installationId;
}

export interface UploadStart {
  matter_id: string;
  name: string;
}

export interface UploadTicket {
  object: 'upload';
  id: string;
  upload_url: string;
  storage_path: string;
  expires_in: number;
}

/** Phase 1: a signed URL to PUT one document to, under this firm's prefix, for a matter the caller reaches. */
export async function beginUpload(ctx: CoreContext, input: UploadStart): Promise<UploadTicket> {
  requireScope(ctx, 'files:write');
  const installationId = uploadingInstallation(ctx);
  await getOne(ctx.db, 'matters', 'notion_id', 'notion_id', input.matter_id);
  const id = randomUUID();
  const path = `${uploadPrefix(ctx.firmId, installationId, id)}${safeObjectName(input.name)}`;
  const { data, error } = await firmStorage(ctx.firmId).storage.from(UPLOAD_BUCKET).createSignedUploadUrl(path);
  if (error || !data) throw new Error(`signed upload url failed: ${error?.message ?? 'none'}`);
  return { object: 'upload', id, upload_url: data.signedUrl, storage_path: path, expires_in: UPLOAD_URL_SECONDS };
}

export interface UploadCompletion {
  matter_id: string;
  name: string;
  storage_path: string;
}

/**
 * Phase 2: the document becomes a file on the matter. The path is checked
 * against the prefix phase 1 derived for this firm, installation and upload
 * before anything is looked up, so a path naming another firm's object is
 * refused without saying whether it exists.
 */
export async function completeUpload(ctx: CoreContext, uploadId: string, input: UploadCompletion): Promise<FileDto> {
  requireScope(ctx, 'files:write');
  const installationId = uploadingInstallation(ctx);
  if (!UPLOAD_ID.test(uploadId)) throw new ApiProblem('not_found');
  const check = checkPathUnder(input.storage_path, uploadPrefix(ctx.firmId, installationId, uploadId));
  if (!check.ok) {
    throw new ApiProblem('validation_failed', {
      errors: [{ pointer: '/storage_path', detail: 'not the path this upload was given' }],
    });
  }
  const matter = await getOne(ctx.db, 'matters', 'notion_id, name', 'notion_id', input.matter_id);

  const verified = await verifyStorageObjects(firmStorage(ctx.firmId), UPLOAD_BUCKET, [input.storage_path]);
  if (!verified.get(input.storage_path)?.exists) {
    throw new ApiProblem('validation_failed', {
      errors: [{ pointer: '/storage_path', detail: 'nothing was uploaded to this path yet' }],
    });
  }

  const now = new Date().toISOString();
  const { data, error } = await ctx.db
    .from('files')
    .insert({
      firm_id: ctx.firmId,
      notion_id: mintId('file'),
      notion_url: '',
      name: input.name,
      matter_id: input.matter_id,
      matter_name: (matter.name as string | null) ?? '',
      origin: 'API upload',
      file_urls: [{ name: input.name, url: '', path: input.storage_path }],
      created_time: now,
      date_received: manilaToday(),
    })
    .select(FILE_COLUMNS)
    .single();
  if (error) {
    if (error.code === '42501') throw new ApiProblem('not_found');
    throw new Error(`files insert failed: ${error.message}`);
  }
  const file = toFile(data as unknown as Row);
  recordAudit(ctx, { entityType: 'File', entityId: file.id, entityName: file.name, action: 'files.uploaded' });
  return file;
}
