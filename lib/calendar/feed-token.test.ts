import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { hashFeedToken, mintFeedToken, openFeedToken, sealFeedToken } from './feed-token';

const key = randomBytes(32);
const otherKey = randomBytes(32);

describe('hashFeedToken', () => {
  it('is the digest the migration computed in SQL for stored tokens', () => {
    // encode(sha256(convert_to('abc', 'UTF8')), 'hex')
    expect(hashFeedToken('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });

  it('is 64 lowercase hex characters, the column CHECK', () => {
    expect(hashFeedToken(mintFeedToken())).toMatch(/^[0-9a-f]{64}$/);
  });

  it('hashes the UTF-8 bytes, so a non-ASCII legacy token matches too', () => {
    // encode(sha256(convert_to('ñ', 'UTF8')), 'hex')
    expect(hashFeedToken('ñ')).toBe('024bb90888ca89a15a19e9bdd8c712bfb070465fce1ef25e43c170ea44fc5e5f');
  });
});

describe('mintFeedToken', () => {
  it('is 43 base64url characters (256 bits), never repeated', () => {
    const a = mintFeedToken();
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(mintFeedToken()).not.toBe(a);
  });
});

describe('sealing', () => {
  it('opens to the token it sealed', () => {
    const token = mintFeedToken();
    const sealed = sealFeedToken(token, key);
    expect(sealed).not.toContain(token);
    expect(openFeedToken(sealed, key)).toBe(token);
  });

  it('answers null, not a throw, under another key', () => {
    expect(openFeedToken(sealFeedToken('t', key), otherKey)).toBeNull();
  });

  it('answers null for a blob that is not a sealed bag', () => {
    expect(openFeedToken('not-sealed', key)).toBeNull();
    expect(openFeedToken('', key)).toBeNull();
  });
});
