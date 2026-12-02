import { describe, expect, it } from 'vitest';
import { createHash, createPublicKey, verify } from 'node:crypto';
import { checkCallback, clientAssertion, generateSigningKey, pkcePair, publishedManifest, reverseHost, startAuthorization, type Discovery } from './connect.ts';

const discovery: Discovery = {
  issuer: 'https://lumilex.example.org',
  authorize_url: 'https://lumilex.example.org/oauth/authorize',
  token_url: 'https://lumilex.example.org/api/oauth/token',
  revocation_url: 'https://lumilex.example.org/api/oauth/revoke',
  api_base: 'https://lumilex.example.org/api/v1',
};

describe('the notifier as a connected app', () => {
  it('makes an S256 pair', () => {
    const { verifier, challenge } = pkcePair();
    expect(verifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(challenge).toBe(createHash('sha256').update(verifier).digest('base64url'));
  });

  it('moves its manifest onto the host it is served from, with its own key', () => {
    const { key } = generateSigningKey('k1');
    const m = publishedManifest({ publisher: { name: 'P', url: 'https://x', email: 'a@b.c' }, jwks: {} }, 'https://quiet-river.example.net', key.publicJwk);
    expect(m.id).toBe(`${reverseHost('quiet-river.example.net')}.hearing-notifier`);
    expect(m.redirectUris).toEqual(['https://quiet-river.example.net/oauth/callback']);
    expect(m.webhookHosts).toEqual(['quiet-river.example.net']);
    expect(m.jwks).toEqual({ keys: [key.publicJwk] });
    expect(JSON.stringify(m)).not.toContain('"d"');
  });

  it('sends a partner to authorize with PKCE S256 and a fresh state', () => {
    const { url, pending } = startAuthorization({
      discovery, manifestUrl: 'https://n.example/lumilex.json', clientId: 'example.n.hearing-notifier',
      redirectUri: 'https://n.example/oauth/callback', scopes: ['matters:read'], grant: 'install',
    });
    const q = new URL(url).searchParams;
    expect(q.get('code_challenge_method')).toBe('S256');
    expect(q.get('code_challenge')).toBe(createHash('sha256').update(pending.verifier).digest('base64url'));
    expect(q.get('state')).toBe(pending.state);
  });

  it('signs an assertion its public key verifies, for the token endpoint only', () => {
    const { key } = generateSigningKey('k1');
    const jws = clientAssertion('example.n.hearing-notifier', discovery.token_url, key);
    const [h, b, sig] = jws.split('.');
    const pub = createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: key.publicJwk.x }, format: 'jwk' });
    expect(verify(null, Buffer.from(`${h}.${b}`), pub, Buffer.from(sig, 'base64url'))).toBe(true);
    expect(JSON.parse(Buffer.from(b, 'base64url').toString())).toMatchObject({ iss: 'example.n.hearing-notifier', aud: discovery.token_url });
  });

  it('takes a callback only for its own state, from the right issuer', () => {
    const pending = { state: 's1', verifier: 'v', createdAt: Date.now() };
    const q = (o: Record<string, string>) => new URLSearchParams(o);
    expect(checkCallback(q({ state: 's1', iss: discovery.issuer, code: 'c' }), pending, discovery.issuer)).toEqual({ ok: true, code: 'c' });
    expect(checkCallback(q({ state: 's2', iss: discovery.issuer, code: 'c' }), pending, discovery.issuer)).toMatchObject({ ok: false, reason: 'no_such_state' });
    expect(checkCallback(q({ state: 's1', iss: 'https://evil.example', code: 'c' }), pending, discovery.issuer)).toMatchObject({ ok: false, reason: 'wrong_issuer' });
    expect(checkCallback(q({ state: 's1', iss: discovery.issuer, error: 'access_denied' }), pending, discovery.issuer)).toMatchObject({ ok: false, reason: 'denied' });
    expect(checkCallback(q({ state: 's1', iss: discovery.issuer, code: 'c' }), { ...pending, createdAt: 0 }, discovery.issuer)).toMatchObject({ ok: false, reason: 'expired' });
  });
});
