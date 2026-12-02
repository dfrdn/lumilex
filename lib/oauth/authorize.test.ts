import { describe, expect, it } from 'vitest';
import { codeRedirect, deniedRedirect, fitToManifest, mayMintServiceCode, parseAuthorizeParams, authorizeQuery } from './authorize';
import { afterSignIn } from './after-sign-in';
import type { ConnectedManifest } from '@/lib/apps/connected-manifest';

const CHALLENGE = 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM';
const base = {
  response_type: 'code',
  client_id: 'com.example.notifier.x',
  manifest_url: 'https://notifier.example.com/m.json',
  redirect_uri: 'https://notifier.example.com/cb',
  state: 'abc',
  code_challenge: CHALLENGE,
  code_challenge_method: 'S256',
};
const manifest = {
  id: 'com.example.notifier.x',
  redirectUris: ['https://notifier.example.com/cb'],
  principal: 'both',
  scopes: [{ scope: 'calendar:read', why: '' }, { scope: 'tasks:read', why: '' }],
} as unknown as ConnectedManifest;

const params = (over: Record<string, string | string[] | undefined> = {}) => {
  const r = parseAuthorizeParams({ ...base, ...over });
  if (!r.ok) throw new Error(r.error);
  return r.params;
};

describe('the authorization request', () => {
  it('parses a complete S256 request, defaulting to an install', () => {
    expect(params()).toMatchObject({ clientId: 'com.example.notifier.x', grant: 'install', scopes: null });
  });

  it('refuses plain PKCE, no PKCE, another response type and repeated parameters', () => {
    expect(parseAuthorizeParams({ ...base, code_challenge_method: 'plain' })).toEqual({ ok: false, error: 'pkce_s256_required' });
    expect(parseAuthorizeParams({ ...base, code_challenge: undefined })).toEqual({ ok: false, error: 'pkce_s256_required' });
    expect(parseAuthorizeParams({ ...base, response_type: 'token' })).toEqual({ ok: false, error: 'unsupported_response_type' });
    expect(parseAuthorizeParams({ ...base, redirect_uri: ['a', 'b'] })).toEqual({ ok: false, error: 'invalid_request' });
    expect(parseAuthorizeParams({ ...base, state: undefined })).toEqual({ ok: false, error: 'invalid_request' });
    expect(parseAuthorizeParams({ ...base, manifest_url: 'http://notifier.example.com/m.json' })).toEqual({ ok: false, error: 'invalid_request' });
    expect(parseAuthorizeParams({ ...base, scope: 'calendar:read admin:everything' })).toEqual({ ok: false, error: 'invalid_scope' });
    expect(parseAuthorizeParams({ ...base, grant: 'firm' })).toEqual({ ok: false, error: 'invalid_request' });
  });

  it('matches the redirect byte for byte', () => {
    expect(fitToManifest(params(), manifest)).toMatchObject({ ok: true });
    for (const r of ['https://notifier.example.com/cb/', 'https://NOTIFIER.example.com/cb', 'https://notifier.example.com/cb?x=1', 'https://notifier.example.com/c']) {
      expect(fitToManifest(params({ redirect_uri: r }), manifest), r).toEqual({ ok: false, error: 'redirect_uri_mismatch' });
    }
  });

  it('holds the app to its own id and its declared scopes, and a person’s grant to the firm’s', () => {
    expect(fitToManifest(params({ client_id: 'com.example.notifier.y' }), manifest)).toEqual({ ok: false, error: 'client_mismatch' });
    expect(fitToManifest(params({ scope: 'matters:read' }), manifest)).toEqual({ ok: false, error: 'invalid_scope' });
    expect(fitToManifest(params({ scope: 'tasks:read' }), manifest)).toEqual({ ok: true, scopes: ['tasks:read'] });
    expect(fitToManifest(params({ grant: 'user' }), manifest, { grantedScopes: ['calendar:read'] })).toEqual({ ok: true, scopes: ['calendar:read'] });
    expect(fitToManifest(params({ grant: 'user', scope: 'tasks:read' }), manifest, { grantedScopes: ['calendar:read'] })).toEqual({ ok: false, error: 'invalid_scope' });
    expect(fitToManifest(params({ grant: 'user' }), { ...manifest, principal: 'service' })).toEqual({ ok: false, error: 'delegate_not_offered' });
  });

  it('lets only an installer take a code for the firm’s own account', () => {
    expect(mayMintServiceCode('partner', 2)).toBe(true);
    expect(mayMintServiceCode('lawyer', 0)).toBe(true);
    expect(mayMintServiceCode('lawyer', 1)).toBe(false);
    expect(mayMintServiceCode('admin', 0)).toBe(false);
    expect(mayMintServiceCode('super_user', 0)).toBe(false);
  });

  it('sends the code with its state and the issuer, and round-trips the query', () => {
    const u = new URL(codeRedirect('https://notifier.example.com/cb', { code: 'c', state: 's', iss: 'https://lumilex.test' }));
    expect([u.searchParams.get('code'), u.searchParams.get('state'), u.searchParams.get('iss')]).toEqual(['c', 's', 'https://lumilex.test']);
    expect(new URL(deniedRedirect('https://notifier.example.com/cb', { state: 's', iss: 'i' })).searchParams.get('error')).toBe('access_denied');
    const p = params({ scope: 'tasks:read calendar:read' });
    expect(params(Object.fromEntries(new URLSearchParams(authorizeQuery(p))))).toEqual(p);
  });
});

describe('after sign-in', () => {
  it('returns to an interrupted authorize request and nowhere else', () => {
    const next = `/oauth/authorize?${new URLSearchParams(base).toString()}`;
    expect(afterSignIn(`?next=${encodeURIComponent(next)}`)).toBe(next);
    for (const bad of ['https://evil.example.com/oauth/authorize?x', '//evil.example.com/oauth/authorize?x', '/dashboard', '/oauth/authorize?a=\\b']) {
      expect(afterSignIn(`?next=${encodeURIComponent(bad)}`), bad).toBe('/');
    }
    expect(afterSignIn('')).toBe('/');
  });
});
