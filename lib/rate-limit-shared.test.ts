import { describe, expect, it } from 'vitest';
import { interpretLedgerReply, rateLimitHeaders } from './rate-limit-shared';

const opts = { limit: 10, windowSeconds: 60 };
const NOW = Date.parse('2026-12-01T04:00:30Z');

describe('interpretLedgerReply', () => {
  it('reads the row the RPC returns, as an array or a single object', () => {
    const row = { allowed: true, remaining: 7, reset_at: '2026-12-01T04:01:00+00:00' };
    for (const data of [[row], row]) {
      expect(interpretLedgerReply(data, null, opts, NOW)).toEqual({
        allowed: true, remaining: 7, resetAt: Date.parse('2026-12-01T04:01:00Z'), failed: false,
      });
    }
  });

  it('passes a refusal through as a refusal, not a failure', () => {
    const r = interpretLedgerReply([{ allowed: false, remaining: 0, reset_at: '2026-12-01T04:01:00Z' }], null, opts, NOW);
    expect(r.allowed).toBe(false);
    expect(r.failed).toBe(false);
  });

  it('fails closed on an error, for the whole window', () => {
    expect(interpretLedgerReply(null, { message: 'connection refused' }, opts, NOW)).toEqual({
      allowed: false, remaining: 0, resetAt: NOW + 60_000, failed: true,
    });
  });

  it('fails closed on no row or a malformed one', () => {
    for (const data of [null, [], [{}], [{ allowed: 'yes', remaining: 1, reset_at: 'x' }], [{ allowed: true, remaining: 1, reset_at: 'not a date' }]]) {
      const r = interpretLedgerReply(data, null, opts, NOW);
      expect(r.allowed).toBe(false);
      expect(r.failed).toBe(true);
    }
  });

  it('never reports a negative remainder', () => {
    expect(interpretLedgerReply([{ allowed: false, remaining: -3, reset_at: '2026-12-01T04:01:00Z' }], null, opts, NOW).remaining).toBe(0);
  });
});

describe('rateLimitHeaders', () => {
  it('sends the limit, the remainder and the seconds to the reset', () => {
    expect(rateLimitHeaders({ allowed: true, remaining: 4, resetAt: NOW + 29_500 }, 10, NOW)).toEqual({
      'RateLimit-Limit': '10', 'RateLimit-Remaining': '4', 'RateLimit-Reset': '30',
    });
  });

  it('adds Retry-After to a refusal, never less than a second', () => {
    expect(rateLimitHeaders({ allowed: false, remaining: 0, resetAt: NOW - 5 }, 10, NOW)).toEqual({
      'RateLimit-Limit': '10', 'RateLimit-Remaining': '0', 'RateLimit-Reset': '1', 'Retry-After': '1',
    });
  });
});
