import { NextResponse } from 'next/server';
import { forEachActiveFirm } from '@/lib/tenancy/fan-out';
import { featureSkip, resolveFeature } from '@/lib/firm/features';
import type { ApiFeature } from '@/lib/apps/api-feature';
import { deliverDue, hasActiveEndpoints, pruneAppTables } from '@/lib/webhooks/deliver';

export const maxDuration = 60;
const BUDGET_MS = 50_000;
/** No one firm's slow receivers take the whole minute from the others. */
const PER_FIRM_MS = 20_000;

/**
 * GET /api/cron/app-webhooks
 *
 * Every minute, per firm: send the webhook deliveries that are due, signed,
 * retried on the backoff schedule (lib/webhooks/deliver.ts), within one
 * shared 50-second budget — what is left goes next minute. A firm with no
 * endpoint switched on comes back `skipped: 'no endpoints'`, and one with
 * neither the Developer API nor Connected apps on is skipped with that
 * reason: its apps are told nothing. With one on and not the other, the apps
 * riding on the one that is off wait (lib/webhooks/deliver.ts). No firm gets more than 20 seconds of the minute. Each run also
 * prunes the outbox (30 days), the API usage ledger (35 days) and spent
 * idempotency keys (a day) and spent client-assertion ids.
 *
 * Nothing else ever sends the deliveries: no route calls this one with the
 * secret to hurry it along.
 *
 * Auth: CRON_SECRET via `Authorization: Bearer <secret>`. Service-role
 * throughout — there is no JWT on this path.
 */
export async function GET(req: Request) {
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret || req.headers.get('authorization') !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const deadline = Date.now() + BUDGET_MS;
  const results = await forEachActiveFirm(async ({ firm }) => {
    const pruned = await pruneAppTables(firm.id);
    if (!(await hasActiveEndpoints(firm.id))) return { skipped: 'no endpoints', pruned };
    const [api, connected] = await Promise.all([resolveFeature(firm.id, 'api_access'), resolveFeature(firm.id, 'connected_apps')]);
    if (!api.available && !connected.available) return { ...featureSkip(api), pruned };
    const off = new Set<ApiFeature>([...(api.available ? [] : ['api_access' as const]), ...(connected.available ? [] : ['connected_apps' as const])]);
    return { ...(await deliverDue(firm.id, Math.min(deadline, Date.now() + PER_FIRM_MS), off)), pruned };
  });
  return NextResponse.json({ results });
}
