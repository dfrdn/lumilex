import { describe, expect, it } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Session } from '@/lib/session';
import type { ApiContext } from '@/lib/api/v1/with-api';
import { effectiveScopes } from '@/lib/apps/scopes';
import { coreContextForApi, coreContextForSession, requireScope, ScopeError } from './context';

const db = {} as SupabaseClient;
const session: Session = {
  firmId: 'firm-a',
  user: { notionUserId: 'person-1', name: 'A. Lawyer', email: 'a@example.test', nickname: 'A', role: 'lawyer' },
};

describe('coreContextForSession', () => {
  it('holds what the app declares: its uses as reads, its writes as writes', () => {
    const ctx = coreContextForSession(session, db, 'tasks', { ip: '10.0.0.1' });
    expect([...ctx.scopes].sort()).toEqual(['matters:read', 'tasks:read', 'tasks:write']);
    expect(ctx.actor).toEqual({ kind: 'person', personId: 'person-1', name: 'A. Lawyer', role: 'lawyer' });
    expect(ctx.firmId).toBe('firm-a');
    expect(ctx.ip).toBe('10.0.0.1');
  });

  it('refuses a call outside the app: Tasks reads no invoices', () => {
    const ctx = coreContextForSession(session, db, 'tasks');
    expect(() => requireScope(ctx, 'tasks:write')).not.toThrow();
    expect(() => requireScope(ctx, 'invoices:read')).toThrow(ScopeError);
  });

  it('refuses an app id that is not built in', () => {
    expect(() => coreContextForSession(session, db, 'internal.x')).toThrow(/no built-in app/);
  });
});

describe('coreContextForApi', () => {
  const api = {
    firmId: 'firm-a', db, requestId: 'r', ip: '1.2.3.4',
    app: { id: 'internal.1', name: 'Sync', installationId: 'inst-1' },
    key: { id: 'key-1', prefix: 'lmx_key_abc', expiresAt: '2027-01-01T00:00:00Z' },
    scopes: ['tasks:read', 'files:content', 'not-a-scope'],
    principal: { id: 'svc-1', kind: 'service', role: 'lawyer' },
    audit: () => {},
  } as ApiContext;

  it('is the app, with its key’s scopes', () => {
    const ctx = coreContextForApi(api);
    expect(ctx.actor).toEqual({
      kind: 'app', principalId: 'svc-1', installationId: 'inst-1', appId: 'internal.1', appName: 'Sync', tokenId: 'key-1',
    });
    expect([...ctx.scopes].sort()).toEqual(['files:content', 'tasks:read']);
    expect(ctx.db).toBe(db);
  });

  it('lets files:content cover files:read and nothing wider', () => {
    const ctx = coreContextForApi(api);
    expect(() => requireScope(ctx, 'files:read')).not.toThrow();
    expect(() => requireScope(ctx, 'tasks:write')).toThrow(ScopeError);
    try {
      requireScope(ctx, 'tasks:write');
    } catch (err) {
      expect((err as ScopeError).code).toBe('scope_missing');
      expect((err as ScopeError).extra.required_scope).toBe('tasks:write');
    }
  });

  it('agrees with /api/v1 when a files:content key is under a grant narrowed to files:read', () => {
    const ctx = coreContextForApi({ ...api, scopes: effectiveScopes(['files:content'], ['files:read']) });
    expect(() => requireScope(ctx, 'files:read')).not.toThrow();
    expect(() => requireScope(ctx, 'files:content')).toThrow(ScopeError);
  });
});
