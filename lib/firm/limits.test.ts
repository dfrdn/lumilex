import { describe, expect, it } from 'vitest';
import { DEFAULT_PROPOSALS_PER_DAY, agentLimitsSchema, proposalsPerDay } from './limits';

describe('the suggestions ceiling', () => {
  it('is the firm’s own, or 200', () => {
    expect(DEFAULT_PROPOSALS_PER_DAY).toBe(200);
    expect(proposalsPerDay(null)).toBe(200);
    expect(proposalsPerDay(undefined)).toBe(200);
    expect(proposalsPerDay({ proposalsPerDay: 2 })).toBe(2);
  });

  it('takes a whole number from 1 to 5000 and nothing else — the range the trigger honours', () => {
    for (const ok of [1, 200, 5000]) expect(agentLimitsSchema.safeParse({ proposalsPerDay: ok }).success).toBe(true);
    for (const bad of [0, -1, 5001, 1.5, '20', null]) expect(agentLimitsSchema.safeParse({ proposalsPerDay: bad }).success).toBe(false);
    expect(agentLimitsSchema.safeParse({}).success).toBe(false);
  });
});
