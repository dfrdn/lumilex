import { describe, expect, it } from 'vitest';
import { effectiveScopes, manifestScopes, scopeCovers, validateScopes } from './scopes';

describe('validateScopes', () => {
  it('lets an app with agents only read, file suggestions and manage its webhooks', () => {
    const refused = validateScopes(['tasks:write'], { agents: true });
    expect(refused.ok).toBe(false);
    if (!refused.ok) expect(refused.problems[0]).toMatch(/^tasks:write: an app with agents/);

    expect(validateScopes(['matters:read', 'proposals:write', 'webhooks:manage'], { agents: true })).toEqual({
      ok: true,
      scopes: ['matters:read', 'proposals:write', 'webhooks:manage'],
    });
  });

  it('refuses the records no app is ever granted', () => {
    for (const s of ['settings:read', 'audit:read', 'expenses:read']) {
      const check = validateScopes([s]);
      expect(check.ok, s).toBe(false);
      if (!check.ok) expect(check.problems[0]).toMatch(/is never granted to an app$/);
    }
  });

  it('refuses a scope it does not know', () => {
    const check = validateScopes(['matters:delete']);
    expect(check).toEqual({ ok: false, problems: ['matters:delete: not a scope'] });
  });

  it('refuses an empty list', () => {
    expect(validateScopes([])).toEqual({ ok: false, problems: ['at least one scope is needed'] });
  });

  it('sorts and de-duplicates', () => {
    expect(validateScopes(['tasks:write', 'matters:read', 'tasks:write'])).toEqual({
      ok: true,
      scopes: ['matters:read', 'tasks:write'],
    });
  });
});

describe('scopeCovers', () => {
  it('files:content covers files:read, and not the other way round', () => {
    expect(scopeCovers(['files:content'], 'files:read')).toBe(true);
    expect(scopeCovers(['files:read'], 'files:content')).toBe(false);
  });

  it('write does not cover read', () => {
    expect(scopeCovers(['tasks:write'], 'tasks:read')).toBe(false);
    expect(scopeCovers(['tasks:read'], 'tasks:read')).toBe(true);
  });
});

describe('effectiveScopes', () => {
  it('is what both the key and the grant cover', () => {
    expect(effectiveScopes(['tasks:read', 'tasks:write', 'not-a-scope'], ['tasks:read'])).toEqual(['tasks:read']);
    expect(effectiveScopes(['matters:read'], ['tasks:read'])).toEqual([]);
  });

  it('keeps files:read for a files:content key under a grant narrowed to files:read', () => {
    expect(effectiveScopes(['files:content'], ['files:read'])).toEqual(['files:read']);
    expect(effectiveScopes(['files:read'], ['files:content'])).toEqual(['files:read']);
    expect(effectiveScopes(['files:content'], ['files:content']).sort()).toEqual(['files:content', 'files:read']);
  });
});

describe('manifestScopes', () => {
  it('reads every use that has a scope and writes only what is declared', () => {
    expect(manifestScopes({ uses: ['tasks', 'matters', 'expenses'], writes: ['tasks'] }))
      .toEqual(['matters:read', 'tasks:read', 'tasks:write']);
    expect(manifestScopes({ uses: ['files', 'settings'] })).toEqual(['files:read']);
  });
});
