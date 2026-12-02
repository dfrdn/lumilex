/*
 * When a failed delivery is tried again, and when an endpoint is switched off
 * (docs/rfcs/0001-implementation-spec.md, E3). Pure.
 *
 * After the first attempt fails: 1 minute, 5 minutes, 30 minutes, 2 hours,
 * 6 hours, 12 hours, 24 hours, 24 hours — nine attempts in about three days —
 * then the delivery is `dead` and only a redelivery sends it again.
 *
 * An endpoint is switched off when it has been failing for three days — counted
 * from the first failure since its last success, never from the success
 * itself, so an endpoint that was simply quiet is not switched off on its
 * first failure — or for fifty sending runs in a row. A run counts once
 * however many of the endpoint's deliveries it sent, so a burst that arrives
 * while the receiver is briefly down is one failure, not fifty. A test ping
 * counts toward neither. Its new events stop being queued and its queue
 * waits; the installer and the partners are told; a person turns it back on.
 */

export const RETRY_DELAYS_MINUTES = [1, 5, 30, 120, 360, 720, 1440, 1440] as const;
export const MAX_ATTEMPTS = RETRY_DELAYS_MINUTES.length + 1;

export const DISABLE_AFTER_FAILURES = 50;
export const DISABLE_AFTER_MS = 3 * 24 * 60 * 60 * 1000;

/** When to try again after attempt number `attempt` (1-based) failed, or null when it was the last. */
export function nextAttemptAt(attempt: number, now: Date): Date | null {
  if (!Number.isInteger(attempt) || attempt < 1) throw new Error(`attempt must be a positive integer, got ${attempt}`);
  const delay = RETRY_DELAYS_MINUTES[attempt - 1];
  return delay === undefined ? null : new Date(now.getTime() + delay * 60_000);
}

export interface EndpointHealth {
  /** Failed sending runs in a row. */
  consecutiveFailures: number;
  /** When the first of them was; null while the endpoint is not failing. */
  failingSince: string | null;
}

/** Whether an endpoint that has just failed again should be switched off. */
export function shouldDisable(endpoint: EndpointHealth, now: Date): boolean {
  if (endpoint.consecutiveFailures <= 0) return false;
  if (endpoint.consecutiveFailures >= DISABLE_AFTER_FAILURES) return true;
  if (!endpoint.failingSince) return false;
  return now.getTime() - new Date(endpoint.failingSince).getTime() >= DISABLE_AFTER_MS;
}

export const DISABLED_REASON = {
  failing: 'Switched off after failing for three days, or fifty times in a row.',
} as const;
