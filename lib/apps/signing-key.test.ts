import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { generateKeyPairSync, type KeyObject } from 'node:crypto';
import { SigningKeyError, instanceJwks, instanceSigningKeys, isAppSigningConfigured, parseSigningKey } from './signing-key';

const der = (pair: { privateKey: KeyObject }) => pair.privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64');
const ed25519 = () => der(generateKeyPairSync('ed25519'));
const RSA = der(generateKeyPairSync('rsa', { modulusLength: 2048 }));
const P256 = der(generateKeyPairSync('ec', { namedCurve: 'P-256' }));

const CURRENT = ed25519();
const PREVIOUS = ed25519();

describe('parsing the instance’s signing key', () => {
  it('refuses an RSA or EC key, and anything that is not base64 PKCS#8', () => {
    expect(() => parseSigningKey(RSA)).toThrow(SigningKeyError);
    expect(() => parseSigningKey(P256)).toThrow(SigningKeyError);
    expect(() => parseSigningKey('not a key at all!')).toThrow(SigningKeyError);
    expect(() => parseSigningKey('')).toThrow(SigningKeyError);
  });

  it('gives the same key the same kid, and another key another', () => {
    const a = parseSigningKey(CURRENT);
    expect(parseSigningKey(` ${CURRENT}\n`).kid).toBe(a.kid);
    expect(parseSigningKey(PREVIOUS).kid).not.toBe(a.kid);
    expect(a.publicJwk).toMatchObject({ kty: 'OKP', crv: 'Ed25519', kid: a.kid, use: 'sig', alg: 'EdDSA' });
    expect(a.publicJwk).not.toHaveProperty('d');
  });
});

describe('the instance’s keys from the environment', () => {
  const saved = { current: process.env.APP_SIGNING_KEY, previous: process.env.APP_SIGNING_KEY_PREVIOUS };
  const set = (current?: string, previous?: string) => {
    if (current === undefined) delete process.env.APP_SIGNING_KEY;
    else process.env.APP_SIGNING_KEY = current;
    if (previous === undefined) delete process.env.APP_SIGNING_KEY_PREVIOUS;
    else process.env.APP_SIGNING_KEY_PREVIOUS = previous;
  };
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    set(saved.current, saved.previous);
    vi.restoreAllMocks();
  });

  it('is not configured with the key unset or unusable, and publishes nothing', () => {
    set();
    expect(isAppSigningConfigured()).toBe(false);
    expect(instanceJwks()).toEqual({ keys: [] });
    set('garbage');
    expect(isAppSigningConfigured()).toBe(false);
    expect(instanceJwks()).toEqual({ keys: [] });
    set(RSA);
    expect(isAppSigningConfigured()).toBe(false);
  });

  it('publishes the current key alone outside a rotation, and once when the previous is the same key', () => {
    set(CURRENT);
    expect(instanceJwks().keys.map((k) => k.kid)).toEqual([parseSigningKey(CURRENT).kid]);
    set(CURRENT, CURRENT);
    expect(instanceJwks().keys).toHaveLength(1);
  });

  it('publishes both during a rotation, current first', () => {
    set(CURRENT, PREVIOUS);
    expect(instanceJwks().keys.map((k) => k.kid)).toEqual([parseSigningKey(CURRENT).kid, parseSigningKey(PREVIOUS).kid]);
  });

  it('ignores an unusable previous key rather than turning Connected apps off', () => {
    set(CURRENT, 'truncated');
    expect(isAppSigningConfigured()).toBe(true);
    expect(instanceSigningKeys().previous).toBeNull();
    expect(instanceJwks().keys.map((k) => k.kid)).toEqual([parseSigningKey(CURRENT).kid]);
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('APP_SIGNING_KEY_PREVIOUS is ignored'));
  });

  it('is not configured with only a previous key', () => {
    set(undefined, PREVIOUS);
    expect(isAppSigningConfigured()).toBe(false);
  });
});
