import { describe, expect, it } from 'vitest';
import { DISABLE_AFTER_FAILURES, MAX_ATTEMPTS, nextAttemptAt, shouldDisable } from './backoff';

const now = new Date('2026-12-02T00:00:00Z');
const minutesAfter = (d: Date | null) => (d ? (d.getTime() - now.getTime()) / 60_000 : null);

describe('nextAttemptAt', () => {
  it('backs off 1m, 5m, 30m, 2h, 6h, 12h, 24h, 24h', () => {
    expect([1, 2, 3, 4, 5, 6, 7, 8].map((a) => minutesAfter(nextAttemptAt(a, now)))).toEqual([1, 5, 30, 120, 360, 720, 1440, 1440]);
  });

  it('gives up after the ninth attempt', () => {
    expect(MAX_ATTEMPTS).toBe(9);
    expect(nextAttemptAt(9, now)).toBeNull();
    expect(nextAttemptAt(20, now)).toBeNull();
  });

  it('refuses a nonsense attempt number', () => {
    expect(() => nextAttemptAt(0, now)).toThrow();
  });
});

describe('shouldDisable', () => {
  const day = 24 * 60 * 60 * 1000;
  const ago = (ms: number) => new Date(now.getTime() - ms).toISOString();

  it('never for an endpoint that is not failing', () => {
    expect(shouldDisable({ consecutiveFailures: 0, failingSince: null }, now)).toBe(false);
  });

  it('after fifty failed runs in a row, however recent', () => {
    expect(shouldDisable({ consecutiveFailures: DISABLE_AFTER_FAILURES, failingSince: ago(60_000) }, now)).toBe(true);
    expect(shouldDisable({ consecutiveFailures: DISABLE_AFTER_FAILURES - 1, failingSince: ago(60_000) }, now)).toBe(false);
  });

  it('after three days failing, counted from the first failure', () => {
    expect(shouldDisable({ consecutiveFailures: 3, failingSince: ago(3 * day) }, now)).toBe(true);
    expect(shouldDisable({ consecutiveFailures: 3, failingSince: ago(2 * day) }, now)).toBe(false);
  });

  it('not on the first failure of an endpoint that was simply quiet', () => {
    // Last success ten days ago, nothing sent since, one failure a minute ago.
    expect(shouldDisable({ consecutiveFailures: 1, failingSince: ago(60_000) }, now)).toBe(false);
  });

  it('not without a start to the failing', () => {
    expect(shouldDisable({ consecutiveFailures: 3, failingSince: null }, now)).toBe(false);
  });
});
