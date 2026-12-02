import { createHash } from 'node:crypto';
import { getServiceDbForFirm, firmStoragePath } from '@/lib/tenancy/service-db';
import { signStoragePaths } from '@/lib/storage-sign';
import { instanceHosts } from '@/lib/webhooks/endpoints';
import { probeFixtureTransport, safeFetch } from './outbound-url';
import {
  MAX_MANIFEST_BYTES, connectedIconKey, manifestHost, parseConnectedManifest,
  type ConnectedManifest, type ManifestProblem,
} from './connected-manifest';

/*
 * The IO around a connected app's manifest (docs/rfcs/0001-implementation-spec.md,
 * G3): fetched only through safeFetch, from the manifest's own host and
 * nowhere else, at most 64 KB within 5 seconds, never following a redirect;
 * parsed by the pure rule; and the app's icon kept in the firm's own storage
 * prefix and served signed, so a viewer's browser never asks the publisher
 * for anything.
 */

export const ICON_BUCKET = 'files';
const ICON_URL_SECONDS = 60 * 60;

export type ManifestFetch =
  | { ok: true; raw: unknown; sha256: string }
  | { ok: false; problem: string };

/** GET a manifest. Never throws. */
export async function fetchManifest(url: string, instance: readonly string[]): Promise<ManifestFetch> {
  const host = manifestHost(url);
  if (!host) return { ok: false, problem: 'The manifest address must be https:// on a host name, on the standard port.' };
  const res = await safeFetch(
    url,
    { method: 'GET', headers: { Accept: 'application/json' } },
    {
      allowedHosts: [host],
      instanceHosts: [...instance],
      maxBytes: MAX_MANIFEST_BYTES,
      timeoutMs: 5_000,
      readBody: true,
      ...(probeFixtureTransport(host) ?? {}),
    },
  );
  if (!res.ok) {
    return { ok: false, problem: res.kind === 'blocked_target' ? `${host} resolves to a private address.` : res.message };
  }
  if (res.status !== 200) return { ok: false, problem: `The manifest address answered ${res.status}.` };
  if (!/\bjson\b/i.test(res.contentType ?? '')) return { ok: false, problem: 'The manifest is not served as JSON.' };
  const body = res.body ?? Buffer.alloc(0);
  try {
    return { ok: true, raw: JSON.parse(body.toString('utf8')), sha256: createHash('sha256').update(body).digest('hex') };
  } catch {
    return { ok: false, problem: 'The manifest is not valid JSON.' };
  }
}

export type LoadedManifest =
  | { ok: true; manifest: ConnectedManifest; host: string; sha256: string; url: string }
  | { ok: false; error: 'manifest_unreachable' | 'manifest_invalid'; problems: ManifestProblem[] };

/** Fetch and validate, against this instance's own hosts. */
export async function loadConnectedManifest(firmId: string, url: string): Promise<LoadedManifest> {
  const instance = await instanceHosts(firmId);
  const fetched = await fetchManifest(url, instance);
  if (!fetched.ok) return { ok: false, error: 'manifest_unreachable', problems: [{ pointer: '', detail: fetched.problem }] };
  const parsed = parseConnectedManifest(fetched.raw, { manifestUrl: url, instanceHosts: instance });
  if (!parsed.ok) return { ok: false, error: 'manifest_invalid', problems: parsed.problems };
  return { ok: true, manifest: parsed.manifest, host: parsed.host, sha256: fetched.sha256, url };
}

/** The icon's storage key, in the firm's prefix. */
export function connectedIconPath(firmId: string, appId: string): string {
  return firmStoragePath(firmId, connectedIconKey(appId));
}

/** Keep the app's icon in the firm's own storage. Best effort: an app without one shows the generic mark. */
export async function storeConnectedIcon(firmId: string, appId: string, pngBase64: string): Promise<void> {
  const path = firmStoragePath(firmId, connectedIconKey(appId));
  const { error } = await getServiceDbForFirm(firmId).storage.from('files').upload(path, Buffer.from(pngBase64, 'base64'), { contentType: 'image/png', upsert: true });
  if (error) console.error('[connected] icon upload failed:', error.message);
}

/** Signed icon addresses for installed apps, in one request. */
export async function connectedIconUrls(firmId: string, appIds: readonly string[]): Promise<Map<string, string>> {
  if (appIds.length === 0) return new Map();
  const paths = appIds.map((id) => connectedIconPath(firmId, id));
  const signed = await signStoragePaths(getServiceDbForFirm(firmId), ICON_BUCKET, paths, ICON_URL_SECONDS);
  return new Map(appIds.flatMap((id, i) => (signed.get(paths[i]) ? [[id, signed.get(paths[i])!] as const] : [])));
}
