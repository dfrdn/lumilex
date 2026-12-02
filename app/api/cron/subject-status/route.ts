import { NextResponse } from 'next/server';
import { forEachActiveFirm } from '@/lib/tenancy/fan-out';
import { refreshSubjectStatus, SUBJECT_TYPE_FEATURE } from '@/lib/corporations/status-refresh';
import { featureSkip, resolveFeature } from '@/lib/firm/features';

export const maxDuration = 60;
const BUDGET_MS = 45_000;

/**
 * GET /api/cron/subject-status
 *
 * Every five minutes, per firm: recompute the stored status of companies and
 * marks whose record changed (marked stale by trigger) or whose reading is
 * from an earlier day, in batches, until done or the shared budget runs out —
 * the rest go next run (lib/corporations/status-refresh.ts). Only the types
 * whose practice area the firm has installed: a firm without Trademarks
 * reports `skipped: ['trademarks: switched_off']` and its marks are left as
 * they are.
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
  const results = await forEachActiveFirm(async ({ firm, db }) => {
    const states = await Promise.all(
      Object.entries(SUBJECT_TYPE_FEATURE).map(async ([type, key]) => ({ type, state: await resolveFeature(firm.id, key) })),
    );
    const types = states.filter((s) => s.state.available).map((s) => s.type);
    const skipped = states.filter((s) => !s.state.available).map((s) => featureSkip(s.state).skipped);
    const outcome = await refreshSubjectStatus(db, firm.id, { deadline, types });
    return skipped.length ? { ...outcome, skipped } : outcome;
  });
  return NextResponse.json({ results });
}
