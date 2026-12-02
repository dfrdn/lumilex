import { describe, expect, it } from 'vitest';
import type { EventRow } from '@/lib/events/catalog';
import { classifyResponse, signedDelivery } from './send';
import { newWebhookSecret, verifyWebhook } from './sign';

const event: EventRow = {
  event_id: '3f1c2b9a-0000-4000-8000-000000000001',
  type: 'task.created',
  resource_type: 'task',
  resource_id: 'task-1',
  matter_id: 'matter-1',
  parent_id: null,
  changed: {},
  actor_type: 'human',
  occurred_at: '2026-12-02T00:00:00Z',
};

describe('signedDelivery', () => {
  const secret = newWebhookSecret();
  const now = 1_800_000_000;
  const sent = signedDelivery([secret], 'd-1', event, 'inst-1', now);
  const headers = { id: sent.headers['webhook-id'], timestamp: sent.headers['webhook-timestamp'], signature: sent.headers['webhook-signature'] };

  it('carries msg_<delivery id>, the timestamp, and the envelope as JSON', () => {
    expect(headers.id).toBe('msg_d-1');
    expect(headers.timestamp).toBe(String(now));
    expect(sent.headers['Content-Type']).toBe('application/json');
    expect(JSON.parse(sent.body)).toMatchObject({ id: `evt_${event.event_id}`, type: 'task.created' });
  });

  it('is accepted by a receiver verifying with the endpoint’s secret, over exactly the body sent', () => {
    expect(verifyWebhook(headers, sent.body, [secret], now)).toEqual({ ok: true });
  });

  it('is refused once the timestamp is stale, with another secret, or over another body', () => {
    expect(verifyWebhook(headers, sent.body, [secret], now + 301)).toEqual({ ok: false, reason: 'stale' });
    expect(verifyWebhook(headers, sent.body, [newWebhookSecret()], now)).toEqual({ ok: false, reason: 'mismatch' });
    expect(verifyWebhook(headers, `${sent.body} `, [secret], now)).toEqual({ ok: false, reason: 'mismatch' });
  });

  it('mid-rotation, a receiver holding either secret accepts it', () => {
    const next = newWebhookSecret();
    const both = signedDelivery([next, secret], 'd-2', event, 'inst-1', now);
    const h = { id: both.headers['webhook-id'], timestamp: both.headers['webhook-timestamp'], signature: both.headers['webhook-signature'] };
    expect(verifyWebhook(h, both.body, [secret], now)).toEqual({ ok: true });
    expect(verifyWebhook(h, both.body, [next], now)).toEqual({ ok: true });
  });
});

describe('classifyResponse', () => {
  it('a 2xx is delivered', () => {
    expect(classifyResponse({ ok: true, status: 200, ms: 5 })).toMatchObject({ outcome: 'succeeded', code: 200 });
    expect(classifyResponse({ ok: true, status: 204, ms: 5 })).toMatchObject({ outcome: 'succeeded', code: 204 });
  });

  it('a 302 is a failure, retried, never followed', () => {
    expect(classifyResponse({ ok: true, status: 302, ms: 5 })).toEqual({
      outcome: 'retry', code: 302, error: 'answered 302: redirects are not followed', ms: 5,
    });
  });

  it('a 4xx or 5xx, a timeout or a network failure is retried', () => {
    expect(classifyResponse({ ok: true, status: 503, ms: 5 })).toMatchObject({ outcome: 'retry', code: 503 });
    expect(classifyResponse({ ok: false, kind: 'timeout', message: 'no answer', ms: 10_000 })).toMatchObject({ outcome: 'retry', code: null });
    expect(classifyResponse({ ok: false, kind: 'network', message: 'ECONNRESET', ms: 3 })).toMatchObject({ outcome: 'retry' });
  });

  it('a private target, or an address no longer approved, ends the delivery and says which', () => {
    expect(classifyResponse({ ok: false, kind: 'blocked_target', message: 'x resolves to a private address', ms: 1 }))
      .toMatchObject({ outcome: 'blocked_target', error: 'x resolves to a private address' });
    expect(classifyResponse({ ok: false, kind: 'refused_url', message: 'not a consented host', ms: 0 }))
      .toMatchObject({ outcome: 'blocked_target', error: 'the address is no longer approved: not a consented host' });
  });
});
