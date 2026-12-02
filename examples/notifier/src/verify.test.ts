import { describe, expect, it } from 'vitest';
import vectors from '../../../lib/webhooks/vectors.json';
import { signWebhook } from '../../../lib/webhooks/sign';
import { Deduper, TOLERANCE_SECONDS, verifyDelivery } from './verify.ts';
import { filedLine, hearingLine, isHandled, manilaDay } from './lines.ts';

describe('the notifier’s webhook check', () => {
  it('accepts the published Standard Webhooks vectors', () => {
    for (const v of vectors.vectors) {
      const verdict = verifyDelivery({ id: v.id, timestamp: String(v.timestamp), signature: v.signature }, v.payload, [v.secret], v.timestamp);
      expect(verdict, v.name).toEqual({ ok: true });
    }
  });

  it('accepts what Lumilex signs, with either secret during a rotation', () => {
    const now = 1_800_000_000;
    const body = '{"id":"evt_x","type":"ping"}';
    const current = 'whsec_' + Buffer.from('a'.repeat(32)).toString('base64');
    const previous = 'whsec_' + Buffer.from('b'.repeat(32)).toString('base64');
    const header = signWebhook([current, previous], 'msg_1', now, body);
    expect(verifyDelivery({ id: 'msg_1', timestamp: String(now), signature: header }, body, [previous], now)).toEqual({ ok: true });
    expect(verifyDelivery({ id: 'msg_1', timestamp: String(now), signature: header }, body, [current], now)).toEqual({ ok: true });
  });

  it('refuses a changed body, another id, a wrong secret and missing headers', () => {
    const [v] = vectors.vectors;
    const headers = { id: v.id, timestamp: String(v.timestamp), signature: v.signature };
    expect(verifyDelivery(headers, v.payload + ' ', [v.secret], v.timestamp)).toEqual({ ok: false, reason: 'mismatch' });
    expect(verifyDelivery({ ...headers, id: 'msg_other' }, v.payload, [v.secret], v.timestamp)).toEqual({ ok: false, reason: 'mismatch' });
    expect(verifyDelivery(headers, v.payload, ['whsec_' + Buffer.from('c'.repeat(24)).toString('base64')], v.timestamp))
      .toEqual({ ok: false, reason: 'mismatch' });
    expect(verifyDelivery({ ...headers, signature: null }, v.payload, [v.secret], v.timestamp)).toEqual({ ok: false, reason: 'missing_headers' });
  });

  it('refuses a delivery outside the five-minute window, either side', () => {
    const [v] = vectors.vectors;
    const headers = { id: v.id, timestamp: String(v.timestamp), signature: v.signature };
    expect(verifyDelivery(headers, v.payload, [v.secret], v.timestamp + TOLERANCE_SECONDS)).toEqual({ ok: true });
    expect(verifyDelivery(headers, v.payload, [v.secret], v.timestamp + TOLERANCE_SECONDS + 1)).toEqual({ ok: false, reason: 'stale' });
    expect(verifyDelivery(headers, v.payload, [v.secret], v.timestamp - TOLERANCE_SECONDS - 1)).toEqual({ ok: false, reason: 'stale' });
    expect(verifyDelivery({ ...headers, timestamp: '12.5' }, v.payload, [v.secret], v.timestamp)).toEqual({ ok: false, reason: 'bad_timestamp' });
  });

  it('acts on each delivery id once, and forgets the oldest past its capacity', () => {
    const seen = new Deduper(2);
    seen.add('msg_1');
    seen.add('msg_2');
    expect(seen.has('msg_1')).toBe(true);
    seen.add('msg_1');
    seen.add('msg_3');
    expect(seen.has('msg_2')).toBe(false);
    expect(seen.has('msg_1')).toBe(true);
    expect(seen.has('msg_3')).toBe(true);
  });
});

describe('the notifier’s lines', () => {
  it('handles exactly the three events it subscribes to', () => {
    expect(['hearing.scheduled', 'hearing.rescheduled', 'deliverable.filed'].every(isHandled)).toBe(true);
    expect(isHandled('task.created')).toBe(false);
  });

  it('says when a hearing is, in Manila', () => {
    const item = { kind: 'hearing', id: 'h-1', title: 'Pre-trial', matter_name: 'Sample v. Example', starts_at: '2026-12-15T01:30:00.000Z', all_day: false };
    const line = hearingLine('hearing.scheduled', item, null);
    expect(line).toContain('Hearing set: Pre-trial (Sample v. Example)');
    expect(line).toContain('Dec 15, 2026');
    expect(line).toContain('9:30');
    expect(hearingLine('hearing.rescheduled', null, 'Sample v. Example')).toBe('Hearing moved (Sample v. Example). Open Lumilex for the date.');
  });

  it('names a filed deliverable and its status', () => {
    expect(filedLine({ id: 'd-1', name: 'Answer', matter_name: null, status: 'Filed or Sent out' })).toBe('Filed: Answer — Filed or Sent out');
  });

  it('counts days in Manila, not UTC', () => {
    expect(manilaDay(new Date('2026-12-14T17:00:00.000Z'))).toBe('2026-12-15');
    expect(manilaDay(new Date('2026-12-14T15:00:00.000Z'), 1)).toBe('2026-12-15');
  });
});
