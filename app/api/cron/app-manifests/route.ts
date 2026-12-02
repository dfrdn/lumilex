import { NextResponse } from 'next/server';
import { forEachFirmWithFeature } from '@/lib/tenancy/fan-out';
import { refreshFirmManifests } from '@/lib/apps/manifest-refresh';

export const maxDuration = 300;

/**
 * GET /api/cron/app-manifests
 *
 * Daily, per firm with Connected apps: fetch each installed connected app's
 * manifest again and set it beside what a partner approved
 * (lib/apps/manifest-refresh.ts) — keys and wording taken, a narrower grant
 * applied, a wider one held for a partner, a manifest that stays unreadable
 * reported after 14 days. Every fetch goes through safeFetch to the
 * manifest's own host.
 *
 * Auth: CRON_SECRET via `Authorization: Bearer <secret>`. Service-role
 * throughout — there is no JWT on this path.
 */
export async function GET(req: Request) {
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret || req.headers.get('authorization') !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const results = await forEachFirmWithFeature('connected_apps', async ({ firm }) => refreshFirmManifests(firm.id));
  return NextResponse.json({ results });
}
