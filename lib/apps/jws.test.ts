import { describe, expect, it } from 'vitest';
import { createHmac, generateKeyPairSync, sign } from 'node:crypto';
import { signCompactJws, verifyCompactJws } from './jws';

const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const other = generateKeyPairSync('ed25519');
const jwk = publicKey.export({ format: 'jwk' }) as { x: string };
const jwks = { keys: [{ kty: 'OKP' as const, crv: 'Ed25519' as const, x: jwk.x, kid: 'k1' }] };
const AUD = 'https://lumilex.test/api/oauth/token';
const ID = 'com.example.notifier.x';
const now = 1_800_000_000;
const claims = (over: Record<string, unknown> = {}) => ({ iss: ID, sub: ID, aud: AUD, iat: now, exp: now + 120, jti: 'j-1', ...over });
const verify = (t: string) => verifyCompactJws(t, jwks, { aud: AUD, iss: ID, sub: ID, now });
const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64url');

describe('EdDSA compact JWS', () => {
  it('verifies what its key signed', () => {
    expect(verify(signCompactJws(claims(), privateKey, 'k1'))).toMatchObject({ ok: true, kid: 'k1' });
  });

  it('refuses alg none and an HMAC made with the public key', () => {
    const none = `${b64({ alg: 'none', kid: 'k1' })}.${b64(claims())}.`;
    expect(verify(none)).toEqual({ ok: false, reason: 'malformed' });
    const head = b64({ alg: 'HS256', kid: 'k1' });
    const body = b64(claims());
    const mac = createHmac('sha256', jwk.x).update(`${head}.${body}`).digest('base64url');
    expect(verify(`${head}.${body}.${mac}`)).toEqual({ ok: false, reason: 'alg_not_allowed' });
  });

  it('refuses an unknown kid, another key’s signature, and a tampered payload', () => {
    expect(verify(signCompactJws(claims(), privateKey, 'k9'))).toEqual({ ok: false, reason: 'unknown_kid' });
    expect(verify(signCompactJws(claims(), other.privateKey, 'k1'))).toEqual({ ok: false, reason: 'bad_signature' });
    const [h, , s] = signCompactJws(claims(), privateKey, 'k1').split('.');
    expect(verify(`${h}.${b64(claims({ sub: 'com.evil.x' }))}.${s}`)).toEqual({ ok: false, reason: 'bad_signature' });
  });

  it('holds issuer, subject, audience, expiry, issue time, lifetime and jti', () => {
    const t = (over: Record<string, unknown>) => verify(signCompactJws(claims(over), privateKey, 'k1'));
    expect(t({ iss: 'com.evil.x' })).toEqual({ ok: false, reason: 'wrong_issuer' });
    expect(t({ sub: 'com.evil.x' })).toEqual({ ok: false, reason: 'wrong_subject' });
    expect(t({ aud: 'https://elsewhere.test/token' })).toEqual({ ok: false, reason: 'wrong_audience' });
    expect(t({ aud: ['https://elsewhere.test/token', AUD] })).toMatchObject({ ok: true });
    expect(t({ exp: now - 1 })).toEqual({ ok: false, reason: 'expired' });
    expect(t({ exp: undefined })).toEqual({ ok: false, reason: 'expired' });
    expect(t({ iat: now + 120, exp: now + 200 })).toEqual({ ok: false, reason: 'issued_in_future' });
    expect(t({ iat: now, exp: now + 3600 })).toEqual({ ok: false, reason: 'lifetime_too_long' });
    expect(t({ iat: undefined, exp: now + 3600 })).toEqual({ ok: false, reason: 'lifetime_too_long' });
    expect(t({ jti: undefined })).toEqual({ ok: false, reason: 'jti_missing' });
    expect(t({ jti: 'x'.repeat(129) })).toEqual({ ok: false, reason: 'jti_missing' });
  });

  it('refuses alg none even with a signature present', () => {
    expect(verify(`${b64({ alg: 'none', kid: 'k1' })}.${b64(claims())}.${'A'.repeat(86)}`)).toEqual({ ok: false, reason: 'alg_not_allowed' });
  });

  it('refuses a token not yet valid, and allows a minute of clock skew', () => {
    const t = (over: Record<string, unknown>) => verify(signCompactJws(claims(over), privateKey, 'k1'));
    expect(t({ nbf: now + 120 })).toEqual({ ok: false, reason: 'not_yet_valid' });
    expect(t({ nbf: now + 30 })).toMatchObject({ ok: true });
  });

  it('refuses a header naming critical extensions, even correctly signed', () => {
    const head = b64({ alg: 'EdDSA', kid: 'k1', crit: ['b64'], b64: false });
    const body = b64(claims());
    const sig = sign(null, Buffer.from(`${head}.${body}`, 'ascii'), privateKey).toString('base64url');
    expect(verify(`${head}.${body}.${sig}`)).toEqual({ ok: false, reason: 'malformed' });
  });

  it('refuses garbage', () => {
    for (const bad of ['', 'a.b', 'a.b.c.d', '***.***.***', `${'a'.repeat(9000)}.b.c`]) expect(verify(bad).ok).toBe(false);
  });
});
