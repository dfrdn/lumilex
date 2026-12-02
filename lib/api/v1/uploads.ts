import { firmStoragePath } from '@/lib/tenancy/service-db';

/*
 * Where an app's uploads go: under the firm's own prefix, in a folder for
 * the installation and the upload. Phase 1 mints the path from these; phase 2
 * re-derives the same prefix and refuses any path outside it
 * (lib/storage/upload-path.ts), so an app can only ever complete an upload
 * to a path it was given.
 */

export const UPLOAD_BUCKET = 'files';
export const UPLOAD_URL_SECONDS = 2 * 60 * 60;

export function uploadPrefix(firmId: string, installationId: string, uploadId: string): string {
  return firmStoragePath(firmId, `api-uploads/${installationId}/${uploadId}/`);
}

/** A file name safe as one path segment. */
export function safeObjectName(name: string): string {
  const cleaned = name.normalize('NFKC').replace(/[\\/\u0000-\u001f]/g, '_').replace(/^\.+/, '_').trim();
  return (cleaned || 'file').slice(0, 180);
}

export const UPLOAD_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
