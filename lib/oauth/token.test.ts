import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ResolvedToken } from '@/lib/api/v1/resolve-token';

const h = vi.hoisted(() => ({
  token: null as ResolvedToken | null,
  clientOk: true,
  spend: vi.fn(),
}));

vi.mock('@/lib/audit', () => ({ logAppAudit: vi.fn() }));
vi.mock('@/lib/app-url', () => ({ absoluteAppUrl: (p: string) => `https://firm.example.com${p}` }));
vi.mock('@/lib/firm/features', () => ({ resolveFeature: async () => ({ available: true, reason: null }) }));
vi.mock('@/lib/api/tokens', () => ({
  parseToken: (raw: string | null) => (raw ? { ok: true, kind: 'refresh', raw } : { ok: false }),
  hashToken: (raw: string) => `hash:${raw}`,
}));
vi.mock('@/lib/api/v1/resolve-token', () => ({
  resolveToken: async () => h.token,
  principalOffered: () => true,
}));
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: () => ({ allowed: true, remaining: 59, resetAt: Date.now() + 60_000 }),
}));
vi.mock('@/lib/rate-limit-shared', async (original) => ({
  ...(await original<typeof import('@/lib/rate-limit-shared')>()),
  consumeSharedLimit: h.spend,
}));
vi.mock('./client-assertion', () => ({
  verifyClientAssertion: async () => (h.clientOk ? { ok: true } : { ok: false, reason: 'bad_audience' }),
}));
vi.mock('./tokens', () => ({ exchangeToken: vi.fn(), revokeFamily: vi.fn(async () => 0), revokeTokenById: vi.fn() }));
vi.mock('./token-exchange', () => ({ TOKEN_EXCHANGE: 'urn:ietf:params:oauth:grant-type:token-exchange', handleTokenExchange: vi.fn() }));

const { handleTokenRequest } = await import('./token');

const refresh = (over: Partial<ResolvedToken> = {}): ResolvedToken => ({
  tokenId: 'tok-1', firmId: 'firm-1', kind: 'refresh', prefix: 'lmx_rt', scopes: ['tasks:read'],
  expiresAt: new Date(Date.now() + 3_600_000).toISOString(), revokedAt: null, usedAt: null, familyId: 'fam-1', meta: {},
  installationId: 'inst-1', installationStatus: 'active', installationKind: 'connected', appId: 'app-1',
  grantedScopes: ['tasks:read'],
  principal: { id: 'svc-1', active: true, authUserId: 'u-1', name: 'App', kind: 'service', role: 'admin' },
  blocked: false, principalMode: 'service', pendingScopes: null, ...over,
});

const form = () => new URLSearchParams({
  grant_type: 'refresh_token', refresh_token: 'lmx_rt_leaked',
  client_assertion_type: 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer', client_assertion: 'x.y.z',
});

describe('the token endpoint’s per-installation limit', () => {
  beforeEach(() => {
    h.spend.mockReset();
    h.spend.mockResolvedValue({ allowed: true, remaining: 100, resetAt: Date.now() + 30_000 });
    h.clientOk = true;
  });

  it('is never spent by a caller without the app’s key, whatever token it holds', async () => {
    h.clientOk = false;
    for (const t of [refresh(), refresh({ revokedAt: '2026-12-01T00:00:00Z' }), refresh({ usedAt: '2026-12-01T00:00:00Z' }),
      refresh({ expiresAt: '2026-01-01T00:00:00Z' })]) {
      h.token = t;
      const reply = await handleTokenRequest(form(), '203.0.113.9');
      expect(reply.status).toBe(401);
      expect(reply.body.error).toBe('invalid_client');
      expect(reply.headers?.['RateLimit-Remaining']).toBeUndefined();
    }
    expect(h.spend).not.toHaveBeenCalled();
  });

  it('is spent once the client is proved, before the token’s own state is looked at, and says so', async () => {
    h.token = refresh({ revokedAt: '2026-12-01T00:00:00Z' });
    const reply = await handleTokenRequest(form(), '203.0.113.9');
    expect(h.spend).toHaveBeenCalledWith('firm-1', 'oauth-token:client:inst-1', { limit: 120, windowSeconds: 60 });
    expect(reply.status).toBe(400);
    expect(reply.body.error).toBe('invalid_grant');
    expect(reply.headers?.['RateLimit-Remaining']).toBe('100');
  });

  it('refuses the proved client with 429 and Retry-After once the budget is spent', async () => {
    h.token = refresh();
    h.spend.mockResolvedValue({ allowed: false, remaining: 0, resetAt: Date.now() + 10_000 });
    const reply = await handleTokenRequest(form(), '203.0.113.9');
    expect(reply.status).toBe(429);
    expect(reply.headers?.['Retry-After']).toBeDefined();
  });
});
