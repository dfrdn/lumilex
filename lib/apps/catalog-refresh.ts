import { appBaseUrlOrNull } from '@/lib/app-url';
import { noteCatalogCheck, setRevokedVersions, storeVerifiedCatalog } from '@/lib/platform/firms';
import { probeFixtureTransport, safeFetch } from './outbound-url';
import { manifestHost } from './connected-manifest';
import { MAX_CATALOG_BYTES, MAX_SIGNATURE_BYTES, revocationsByApp } from './catalog';
import { verifyCatalog, type CatalogRefusal } from './catalog-verify';
import { listCatalogs, loadCachedCatalogs, type CatalogRow } from './catalog-store';

/*
 * Fetch every trusted catalog, keep each one only if it verifies, and set the
 * instance's revoked versions from what they say (docs/rfcs/0001-implementation-spec.md,
 * J3). Run once a day by /api/cron/app-catalog before it visits the firms, and
 * by the operator's "Check now".
 *
 * The catalog and its signature are fetched through safeFetch from the
 * catalog's own host and nowhere else, at most 2 MB, never following a
 * redirect. A refusal keeps the last good copy and records why on the
 * catalog's row, so the operator sees "rollback" or "expired" rather than an
 * app list that silently stopped changing.
 */

export type CatalogRefreshOutcome =
  | { catalogId: string; outcome: 'updated'; sequence: number }
  | { catalogId: string; outcome: 'unchanged'; sequence: number }
  | { catalogId: string; outcome: 'refused'; reason: CatalogRefusal | 'unreachable' | 'raced'; detail: string }
  | { catalogId: string; outcome: 'off' };

function platformHosts(): string[] {
  const base = appBaseUrlOrNull();
  try {
    return base ? [new URL(base).hostname.toLowerCase()] : [];
  } catch {
    return [];
  }
}

async function fetchBytes(url: string, host: string, maxBytes: number): Promise<{ ok: true; body: Buffer } | { ok: false; detail: string }> {
  const res = await safeFetch(
    url,
    { method: 'GET', headers: { Accept: 'application/json' } },
    { allowedHosts: [host], instanceHosts: platformHosts(), maxBytes, timeoutMs: 10_000, readBody: true, ...(probeFixtureTransport(host) ?? {}) },
  );
  if (!res.ok) return { ok: false, detail: res.kind === 'blocked_target' ? `${host} resolves to a private address.` : res.message };
  if (res.status !== 200) return { ok: false, detail: `${url} answered ${res.status}.` };
  return { ok: true, body: res.body ?? Buffer.alloc(0) };
}

async function refreshOne(row: CatalogRow, now: Date): Promise<CatalogRefreshOutcome> {
  if (!row.enabled) return { catalogId: row.id, outcome: 'off' };
  const host = manifestHost(row.url);
  const unreachable = async (detail: string): Promise<CatalogRefreshOutcome> => {
    await noteCatalogCheck(row.id, `Unreachable: ${detail}`);
    return { catalogId: row.id, outcome: 'refused', reason: 'unreachable', detail };
  };
  if (!host) return unreachable('the address must be https:// on a host name, on the standard port.');

  const [body, sig] = await Promise.all([
    fetchBytes(row.url, host, MAX_CATALOG_BYTES),
    fetchBytes(`${row.url}.sig`, host, MAX_SIGNATURE_BYTES),
  ]);
  if (!body.ok) return unreachable(body.detail);
  if (!sig.ok) return unreachable(sig.detail);

  const verdict = verifyCatalog(body.body, sig.body, row.publicKeys, {
    lastSequence: row.lastSequence, lastSha256: row.cache?.sha256 ?? null, now,
  });
  if (!verdict.ok) {
    await noteCatalogCheck(row.id, `Refused (${verdict.reason}): ${verdict.detail}`);
    return { catalogId: row.id, outcome: 'refused', reason: verdict.reason, detail: verdict.detail };
  }
  if (verdict.unchanged) {
    await noteCatalogCheck(row.id, null);
    return { catalogId: row.id, outcome: 'unchanged', sequence: verdict.catalog.sequence };
  }
  const stored = await storeVerifiedCatalog(row.id, row.lastSequence, {
    body: verdict.catalog, sha256: verdict.sha256, sequence: verdict.catalog.sequence,
    expiresAt: verdict.catalog.expires_at, kid: verdict.kid,
  });
  if (!stored) return { catalogId: row.id, outcome: 'refused', reason: 'raced', detail: 'Another refresh stored a catalog first.' };
  return { catalogId: row.id, outcome: 'updated', sequence: verdict.catalog.sequence };
}

/** Recompute the instance's revoked versions from every switched-on catalog's last good copy. */
export async function syncRevocations(): Promise<number> {
  const cached = await loadCachedCatalogs({ includeExpired: true });
  const merged = new Map<string, { versions: string[]; reason: string; catalogId: string }>();
  for (const c of cached) {
    for (const [appId, r] of revocationsByApp(c.catalog)) {
      const prior = merged.get(appId);
      merged.set(appId, {
        versions: [...new Set([...(prior?.versions ?? []), ...r.versions])].sort(),
        reason: prior?.reason ?? r.reason,
        catalogId: prior?.catalogId ?? c.catalogId,
      });
    }
  }
  await setRevokedVersions(merged);
  return merged.size;
}

/** Refresh every trusted catalog (or one), then the revocations. Never throws for one catalog's failure. */
export async function refreshCatalogs(opts: { only?: string; now?: Date } = {}): Promise<{ catalogs: CatalogRefreshOutcome[]; revokedApps: number }> {
  const now = opts.now ?? new Date();
  const rows = (await listCatalogs()).filter((r) => !opts.only || r.id === opts.only);
  const catalogs: CatalogRefreshOutcome[] = [];
  for (const row of rows) {
    try {
      catalogs.push(await refreshOne(row, now));
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      console.error(`[app-catalog] ${row.url}:`, detail);
      catalogs.push({ catalogId: row.id, outcome: 'refused', reason: 'unreachable', detail });
    }
  }
  return { catalogs, revokedApps: await syncRevocations() };
}
