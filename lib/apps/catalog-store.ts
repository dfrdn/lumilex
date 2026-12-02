import { cache } from 'react';
import { getSupabase } from '@/lib/supabase';
import { parseCatalog, type Catalog, type CatalogConnectedEntry, type CatalogEntry, type CatalogPublisher } from './catalog';
import type { CatalogKey } from './catalog-verify';
import { NO_SUCH_TABLE } from './instance-policy';

/*
 * The instance's trusted catalogs and the last good copy of each
 * (`platform_catalogs`, `platform_catalog_cache`: global tables, service-role
 * only). Read here, on the eslint allowlist's global-table group; written in
 * lib/platform/firms.ts. Nothing here reads a tenant table.
 *
 * A firm sees listings only from catalogs that are switched on and whose
 * cached copy has not expired: an instance whose catalogs stop being re-signed
 * stops offering their apps, and one with no catalog at all offers none.
 * Installs never depend on this — an installed app runs on what was pinned.
 *
 * Code reaches an instance before `fleet:migrate` brings its schema current,
 * so on a database without the catalog tables every read here answers "no
 * catalogs" rather than failing the connected-app pages that ask.
 */

const missing = (...errors: ({ code?: string } | null)[]) => errors.some((e) => e && NO_SUCH_TABLE.has(e.code ?? ''));

export interface CatalogCacheRow {
  sha256: string;
  sequence: number;
  expiresAt: string;
  fetchedAt: string;
  verifiedKid: string;
}

export interface CatalogRow {
  id: string;
  name: string;
  url: string;
  publicKeys: CatalogKey[];
  enabled: boolean;
  lastSequence: number;
  lastCheckedAt: string | null;
  lastError: string | null;
  addedAt: string;
  cache: CatalogCacheRow | null;
}

const COLUMNS = 'id, name, url, public_keys, enabled, last_sequence, last_checked_at, last_error, added_at';

function toRow(r: Record<string, unknown>, cached: Record<string, unknown> | undefined): CatalogRow {
  return {
    id: r.id as string,
    name: r.name as string,
    url: r.url as string,
    publicKeys: (r.public_keys as CatalogKey[] | null) ?? [],
    enabled: r.enabled as boolean,
    lastSequence: Number(r.last_sequence ?? 0),
    lastCheckedAt: (r.last_checked_at as string | null) ?? null,
    lastError: (r.last_error as string | null) ?? null,
    addedAt: r.added_at as string,
    cache: cached
      ? {
          sha256: cached.sha256 as string,
          sequence: Number(cached.sequence),
          expiresAt: cached.expires_at as string,
          fetchedAt: cached.fetched_at as string,
          verifiedKid: cached.verified_kid as string,
        }
      : null,
  };
}

/** Every catalog the operator added, oldest first, with what is cached of each (never the body). */
export async function listCatalogs(): Promise<CatalogRow[]> {
  const db = getSupabase();
  const [catalogs, caches] = await Promise.all([
    db.from('platform_catalogs').select(COLUMNS).order('added_at'),
    db.from('platform_catalog_cache').select('catalog_id, sha256, sequence, expires_at, fetched_at, verified_kid'),
  ]);
  if (missing(catalogs.error, caches.error)) return [];
  if (catalogs.error) throw new Error(`platform_catalogs read failed: ${catalogs.error.message}`);
  if (caches.error) throw new Error(`platform_catalog_cache read failed: ${caches.error.message}`);
  const byId = new Map(((caches.data ?? []) as Record<string, unknown>[]).map((c) => [c.catalog_id as string, c]));
  return ((catalogs.data ?? []) as Record<string, unknown>[]).map((r) => toRow(r, byId.get(r.id as string)));
}

export interface CachedCatalog {
  catalogId: string;
  catalogName: string;
  catalog: Catalog;
  expiresAt: string;
}

/**
 * The cached catalogs of every catalog that is switched on, parsed again.
 * `includeExpired` is for revocations, which keep applying from the last good
 * copy whatever its age: a revocation only ever narrows.
 */
export async function loadCachedCatalogs(opts: { includeExpired: boolean; now?: Date }): Promise<CachedCatalog[]> {
  const db = getSupabase();
  const [catalogs, caches] = await Promise.all([
    db.from('platform_catalogs').select('id, name, added_at').eq('enabled', true).order('added_at'),
    db.from('platform_catalog_cache').select('catalog_id, body, expires_at'),
  ]);
  if (missing(catalogs.error, caches.error)) return [];
  if (catalogs.error) throw new Error(`platform_catalogs read failed: ${catalogs.error.message}`);
  if (caches.error) throw new Error(`platform_catalog_cache read failed: ${caches.error.message}`);
  const now = (opts.now ?? new Date()).getTime();
  const byId = new Map(((caches.data ?? []) as { catalog_id: string; body: unknown; expires_at: string }[]).map((c) => [c.catalog_id, c]));
  const out: CachedCatalog[] = [];
  for (const c of (catalogs.data ?? []) as { id: string; name: string }[]) {
    const cached = byId.get(c.id);
    if (!cached) continue;
    if (!opts.includeExpired && Date.parse(cached.expires_at) <= now) continue;
    const parsed = parseCatalog(cached.body);
    if (!parsed.ok) continue;
    out.push({ catalogId: c.id, catalogName: c.name, catalog: parsed.catalog, expiresAt: cached.expires_at });
  }
  return out;
}

/** One listing, as a firm sees it: the entry, its publisher and the catalog it came from. */
export interface CatalogListing {
  catalogId: string;
  catalogName: string;
  entry: CatalogEntry;
  publisher: CatalogPublisher | null;
}

/** Pure: the listings of several catalogs, one per app id — the earliest-added catalog wins. */
export function flattenListings(catalogs: readonly CachedCatalog[]): CatalogListing[] {
  const seen = new Set<string>();
  const out: CatalogListing[] = [];
  for (const c of catalogs) {
    const publishers = new Map(c.catalog.publishers.map((p) => [p.id, p]));
    for (const entry of c.catalog.apps) {
      if (seen.has(entry.id)) continue;
      seen.add(entry.id);
      out.push({ catalogId: c.catalogId, catalogName: c.catalogName, entry, publisher: publishers.get(entry.publisher) ?? null });
    }
  }
  return out;
}

/** Every current listing on this instance. React-cached per request. */
export const loadCatalogListings = cache(async (): Promise<CatalogListing[]> =>
  flattenListings(await loadCachedCatalogs({ includeExpired: false })));

/** Pure: the listing and version a connected app's manifest address belongs to, or null. */
export function matchConnectedListing(
  listings: readonly CatalogListing[],
  appId: string,
  manifestUrl: string,
): { listing: CatalogListing & { entry: CatalogConnectedEntry }; version: CatalogConnectedEntry['versions'][number] } | null {
  const listing = listings.find((l) => l.entry.id === appId && l.entry.kind === 'connected');
  if (!listing || listing.entry.kind !== 'connected') return null;
  const version = listing.entry.versions.find((v) => v.manifest_url === manifestUrl);
  return version ? { listing: listing as CatalogListing & { entry: CatalogConnectedEntry }, version } : null;
}
