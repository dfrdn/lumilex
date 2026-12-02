import type { SafeFetchResult } from '@/lib/apps/outbound-url';
import { buildEnvelope, type EventRow } from '@/lib/events/catalog';
import { signWebhook } from './sign';

/*
 * What one delivery sends, and what its answer means
 * (docs/rfcs/0001-implementation-spec.md, E3). Pure: lib/webhooks/deliver.ts
 * does the IO around them, and send.test.ts checks that a receiver verifying
 * the Standard Webhooks way accepts exactly what goes out.
 */

/** The body and headers of one delivery, signed with every live secret. */
export function signedDelivery(
  secrets: string[],
  deliveryId: string,
  event: EventRow,
  installationId: string,
  nowSeconds: number,
): { body: string; headers: Record<string, string> } {
  const body = JSON.stringify(buildEnvelope(event, installationId));
  const msgId = `msg_${deliveryId}`;
  return {
    body,
    headers: {
      'Content-Type': 'application/json',
      'webhook-id': msgId,
      'webhook-timestamp': String(nowSeconds),
      'webhook-signature': signWebhook(secrets, msgId, nowSeconds, body),
    },
  };
}

export type SendVerdict =
  | { outcome: 'succeeded'; code: number; error: null; ms: number }
  /** Worth trying again on the backoff schedule. */
  | { outcome: 'retry'; code: number | null; error: string; ms: number }
  /** Never worth trying again: nothing is to be connected to. */
  | { outcome: 'blocked_target'; code: null; error: string; ms: number };

/**
 * A 2xx is delivered. A 3xx is a failure, never followed. A target that
 * resolved to a private address, or a stored URL that no longer passes the
 * check (a host taken out of the app's consent, say), ends the delivery.
 */
export function classifyResponse(res: SafeFetchResult): SendVerdict {
  if (res.ok && res.status >= 200 && res.status < 300) return { outcome: 'succeeded', code: res.status, error: null, ms: res.ms };
  if (res.ok) {
    const why = res.status >= 300 && res.status < 400 ? `answered ${res.status}: redirects are not followed` : `answered ${res.status}`;
    return { outcome: 'retry', code: res.status, error: why, ms: res.ms };
  }
  if (res.kind === 'refused_url') return { outcome: 'blocked_target', code: null, error: `the address is no longer approved: ${res.message}`, ms: res.ms };
  if (res.kind === 'blocked_target') return { outcome: 'blocked_target', code: null, error: res.message, ms: res.ms };
  return { outcome: 'retry', code: null, error: res.message, ms: res.ms };
}
