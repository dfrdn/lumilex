import { z } from 'zod';

/**
 * Ceilings on the firm's own API (/api/v1), per minute: per key, for the whole
 * firm, and per key on a route that hands out documents. Counted in
 * `api_usage_minute` by consume_api_call(); edited on /platform. A firm that
 * has set nothing gets DEFAULT_API_LIMITS. Client-safe, so the /platform
 * editor validates with the same schema lib/firm/config.ts parses with.
 */
export const apiLimitsSchema = z.object({
  perKeyPerMinute: z.number().int().min(1).max(100_000),
  perFirmPerMinute: z.number().int().min(1).max(1_000_000),
  contentPerMinute: z.number().int().min(1).max(10_000),
});

export type ApiLimits = z.infer<typeof apiLimitsSchema>;

export const DEFAULT_API_LIMITS: ApiLimits = { perKeyPerMinute: 600, perFirmPerMinute: 3000, contentPerMinute: 60 };

/**
 * How many suggestions one installed app's agents may file in a Manila day
 * (`settings.agents.proposalsPerDay`), edited on /platform. The
 * `agent_proposals_daily_cap` trigger reads the same key from the firm row
 * (20261212_proposals_ceiling_per_firm.sql) and falls back to its argument,
 * DEFAULT_PROPOSALS_PER_DAY, when it is absent; POST /api/v1/proposals asks
 * {@link proposalsPerDay} before it opens a run.
 */
export const PROPOSALS_PER_DAY_MAX = 5000;
export const DEFAULT_PROPOSALS_PER_DAY = 200;

export const agentLimitsSchema = z.object({
  proposalsPerDay: z.number().int().min(1).max(PROPOSALS_PER_DAY_MAX),
});

export type AgentLimits = z.infer<typeof agentLimitsSchema>;

/** The firm's ceiling, or the default when it has set none. */
export function proposalsPerDay(limits: AgentLimits | null | undefined): number {
  return limits?.proposalsPerDay ?? DEFAULT_PROPOSALS_PER_DAY;
}
