import { NextResponse } from 'next/server';
import { forEachFirmWithFeature } from '@/lib/tenancy/fan-out';
import { refreshCatalogs } from '@/lib/apps/catalog-refresh';
import { applyCatalogState } from '@/lib/apps/catalog-apply';

export const maxDuration = 300;

/**
 * GET /api/cron/app-catalog
 *
 * Daily. First the instance's trusted catalogs, once: each fetched through
 * safeFetch from its own host, kept only if its signature verifies with a
 * pinned key, its sequence moved forward and it expires within fourteen days
 * (lib/apps/catalog-refresh.ts), and the revoked versions set from them. Then
 * every firm with Connected apps: a revoked version suspended, a Verified mark
 * whose digest no longer matches cleared (lib/apps/catalog-apply.ts). A
 * refused catalog is reported in `catalogs` and keeps its last good copy.
 *
 * Auth: CRON_SECRET via `Authorization: Bearer <secret>`. Service-role
 * throughout — there is no JWT on this path.
 */
export async function GET(req: Request) {
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret || req.headers.get('authorization') !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const refreshed = await refreshCatalogs();
  const results = await forEachFirmWithFeature('connected_apps', async ({ firm }) => applyCatalogState(firm.id));
  return NextResponse.json({ catalogs: refreshed.catalogs, revokedApps: refreshed.revokedApps, results });
}
