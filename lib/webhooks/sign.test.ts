import { describe, expect, it } from 'vitest';
import vectors from './vectors.json';
import { newWebhookSecret, signWebhook, verifyWebhook } from './sign';

const v = vectors.vectors[0];
const headers = (signature: string, timestamp = String(v.timestamp)) => ({ id: v.id, timestamp, signature });

describe('Standard Webhooks signing', () => {
  it('reproduces the published vector', () => {
    for (const vector of vectors.vectors) {
      expect(signWebhook([vector.secret], vector.id, vector.timestamp, vector.payload)).toBe(vector.signature);
    }
  });

  it('verifies the published vector at its own time', () => {
    expect(verifyWebhook(headers(v.signature), v.payload, [v.secret], v.timestamp)).toEqual({ ok: true });
  });

  it('refuses a stale or future timestamp', () => {
    expect(verifyWebhook(headers(v.signature), v.payload, [v.secret], v.timestamp + 301)).toEqual({ ok: false, reason: 'stale' });
    expect(verifyWebhook(headers(v.signature), v.payload, [v.secret], v.timestamp - 301)).toEqual({ ok: false, reason: 'stale' });
  });

  it('refuses a changed body, another secret, or a missing header', () => {
    expect(verifyWebhook(headers(v.signature), `${v.payload} `, [v.secret], v.timestamp).ok).toBe(false);
    expect(verifyWebhook(headers(v.signature), v.payload, [newWebhookSecret()], v.timestamp).ok).toBe(false);
    expect(verifyWebhook({ ...headers(v.signature), id: null }, v.payload, [v.secret], v.timestamp)).toEqual({ ok: false, reason: 'missing_headers' });
  });

  it('signs once per live secret, and either verifies during a rotation', () => {
    const next = newWebhookSecret();
    const both = signWebhook([next, v.secret], v.id, v.timestamp, v.payload);
    expect(both.split(' ')).toHaveLength(2);
    expect(verifyWebhook(headers(both), v.payload, [v.secret], v.timestamp).ok).toBe(true);
    expect(verifyWebhook(headers(both), v.payload, [next], v.timestamp).ok).toBe(true);
  });

  it('makes whsec_ secrets of 32 bytes', () => {
    const s = newWebhookSecret();
    expect(s).toMatch(/^whsec_[A-Za-z0-9+/]+=*$/);
    expect(Buffer.from(s.slice(6), 'base64')).toHaveLength(32);
  });
});
