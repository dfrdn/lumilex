import { getServiceDbForFirm } from '@/lib/tenancy/service-db';
import type { RateLimitOptions, RateLimitResult } from '@/lib/rate-limit';

/*
 * Rate limits that hold across processes and instances
 * (docs/rfcs/0001-implementation-spec.md, L3). `checkRateLimit` counts in this
 * process's memory, so every server instance — and every cold start — hands a
 * caller a fresh budget. A limit that has to mean what it says once a firm is
 * known is spent here instead, in the firm's `rate_limit_ledger` through
 * `consume_rate_limit` (20261212_rate_limit_ledger.sql): one upsert that
 * increments and answers, so two instances racing for the last call are
 * ordered by the row lock.
 *
 * It fails CLOSED. A ledger that cannot be reached refuses the call and logs
 * why: a limit that opens on a database blip is no limit, and every caller of
 * this is an outside app or an outbound fetch that can wait a minute.
 *
 * A limit checked before the firm is known (the token endpoint's per-IP
 * limit) has no firm to file a row under, so it stays on `checkRateLimit` and
 * is per process.
 */

interface LedgerRow {
  allowed: boolean;
  remaining: number;
  reset_at: string;
}

/**
 * The RPC's answer as `checkRateLimit`'s shape. Anything but one well-formed
 * row — an error, no row, a row missing a field — is a refusal until the
 * window would have ended.
 */
export function interpretLedgerReply(
  data: unknown,
  error: { message: string } | null,
  options: RateLimitOptions,
  now: number,
): RateLimitResult & { failed: boolean } {
  const closed = { allowed: false, remaining: 0, resetAt: now + options.windowSeconds * 1000, failed: true };
  if (error) return closed;
  const row = (Array.isArray(data) ? data[0] : data) as Partial<LedgerRow> | null | undefined;
  if (!row || typeof row.allowed !== 'boolean' || typeof row.remaining !== 'number' || typeof row.reset_at !== 'string') return closed;
  const resetAt = new Date(row.reset_at).getTime();
  if (!Number.isFinite(resetAt)) return closed;
  return { allowed: row.allowed, remaining: Math.max(0, row.remaining), resetAt, failed: false };
}

/**
 * Spend one call against `bucket` in the firm's ledger. Same answer as
 * `checkRateLimit`: whether it may go ahead, what is left, and when the
 * window ends (epoch ms).
 */
export async function consumeSharedLimit(
  firmId: string,
  bucket: string,
  options: RateLimitOptions,
): Promise<RateLimitResult> {
  const { data, error } = await getServiceDbForFirm(firmId).rpc('consume_rate_limit', {
    p_firm_id: firmId,
    p_bucket: bucket,
    p_limit: options.limit,
    p_window_seconds: options.windowSeconds,
  });
  const result = interpretLedgerReply(data, error, options, Date.now());
  if (result.failed) {
    console.error(`[rate-limit] consume_rate_limit failed for ${bucket}; refusing:`, error?.message ?? 'no row returned');
  }
  return { allowed: result.allowed, remaining: result.remaining, resetAt: result.resetAt };
}

/**
 * The RateLimit-* headers for an answer (IETF draft `RateLimit-Limit`,
 * `-Remaining`, `-Reset` in seconds, as /api/v1 sends them), with
 * `Retry-After` when it was refused.
 */
export function rateLimitHeaders(result: RateLimitResult, limit: number, now: number): Record<string, string> {
  const resetIn = Math.max(1, Math.ceil((result.resetAt - now) / 1000));
  return {
    'RateLimit-Limit': String(limit),
    'RateLimit-Remaining': String(Math.max(0, result.remaining)),
    'RateLimit-Reset': String(resetIn),
    ...(result.allowed ? {} : { 'Retry-After': String(resetIn) }),
  };
}
