import { describe, expect, it } from 'vitest';
import { bearerToken, crc32, displayPrefix, hashToken, mintToken, parseToken } from './tokens';

describe('tokens', () => {
  it('mints the documented shape for each kind', () => {
    expect(mintToken('api_key').raw).toMatch(/^lmx_key_[0-9A-Za-z]{49}$/);
    expect(mintToken('access').raw).toMatch(/^lmx_at_[0-9A-Za-z]{49}$/);
    expect(mintToken('refresh').raw).toMatch(/^lmx_rt_[0-9A-Za-z]{49}$/);
    expect(mintToken('auth_code').raw).toMatch(/^lmx_code_[0-9A-Za-z]{49}$/);
  });

  it('parses what it mints, and says which kind', () => {
    const t = mintToken('api_key');
    expect(parseToken(t.raw)).toEqual({ ok: true, kind: 'api_key', raw: t.raw });
  });

  it('refuses a typo by its checksum, with no database read', () => {
    const t = mintToken('api_key').raw;
    const i = 20;
    const swapped = t.slice(0, i) + (t[i] === 'a' ? 'b' : 'a') + t.slice(i + 1);
    expect(parseToken(swapped).ok).toBe(false);
    expect(parseToken(t.slice(0, -1)).ok).toBe(false);
    expect(parseToken(`${t}x`).ok).toBe(false);
  });

  it('refuses anything that is not a token, a JWT included', () => {
    for (const raw of ['', 'lmx_key_', 'Bearer x', 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.x', null, undefined]) {
      expect(parseToken(raw as string).ok).toBe(false);
    }
  });

  it('hashes to lowercase hex sha256, and never to the token', () => {
    const t = mintToken('api_key');
    expect(t.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(t.hash).toBe(hashToken(t.raw));
    expect(t.hash).not.toContain(t.raw);
  });

  it('shows the first 16 characters only', () => {
    const t = mintToken('api_key');
    expect(t.prefix).toHaveLength(16);
    expect(t.prefix).toBe(displayPrefix(t.raw));
    expect(t.prefix.startsWith('lmx_key_')).toBe(true);
  });

  it('two keys never collide', () => {
    const seen = new Set(Array.from({ length: 200 }, () => mintToken('api_key').raw));
    expect(seen.size).toBe(200);
  });

  it('computes the standard CRC-32', () => {
    expect(crc32('123456789')).toBe(0xcbf43926);
  });

  it('reads a bearer header', () => {
    expect(bearerToken('Bearer abc')).toBe('abc');
    expect(bearerToken('bearer   abc ')).toBe('abc');
    expect(bearerToken('Basic abc')).toBeNull();
    expect(bearerToken(null)).toBeNull();
  });
});
