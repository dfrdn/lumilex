import { describe, expect, it } from 'vitest';
import { principalOffered } from './resolve-token';

type Mode = 'service' | 'delegate' | 'both' | null;
type Kind = 'service' | 'delegate';

const offered = (principalMode: Mode, principal: Kind, kind: string, meta: Record<string, unknown> = {}) =>
  principalOffered({
    principalMode,
    kind,
    meta,
    principal: { id: 'p-1', active: true, authUserId: 'u-1', name: 'Someone', kind: principal, role: 'lawyer' },
  });

const PANEL = { record_scope: { type: 'matter', id: 'matter-1' } };

describe('whom a connected app’s token may act as', () => {
  it('admits a record-scoped delegate access token under a service-only app: a panel’s token', () => {
    expect(offered('service', 'delegate', 'access', PANEL)).toBe(true);
  });

  it('refuses a delegate access token without a record scope under a service-only app', () => {
    expect(offered('service', 'delegate', 'access', {})).toBe(false);
  });

  it('refuses a delegate refresh token or API key carrying a record scope under a service-only app', () => {
    expect(offered('service', 'delegate', 'refresh', PANEL)).toBe(false);
    expect(offered('service', 'delegate', 'api_key', PANEL)).toBe(false);
  });

  it('never lets a record scope make a service token pass under a delegate-only app', () => {
    expect(offered('delegate', 'service', 'access', PANEL)).toBe(false);
  });

  it('keeps the plain cases as the manifest says', () => {
    expect(offered('service', 'service', 'access')).toBe(true);
    expect(offered('service', 'delegate', 'access')).toBe(false);
    expect(offered('delegate', 'delegate', 'access')).toBe(true);
    expect(offered('delegate', 'service', 'access')).toBe(false);
    expect(offered('delegate', 'delegate', 'refresh')).toBe(true);
    expect(offered('both', 'service', 'access')).toBe(true);
    expect(offered('both', 'delegate', 'refresh')).toBe(true);
    expect(offered(null, 'service', 'api_key')).toBe(true);
  });
});
