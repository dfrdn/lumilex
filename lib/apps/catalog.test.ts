import { describe, expect, it } from 'vitest';
import {
  catalogInstallRedirect, contentPackOwner, isListingRevoked, isVersionRevoked, parseCatalog, revocationsByApp,
  type Catalog, type CatalogConnectedEntry,
} from './catalog';

const SHA = 'c'.repeat(64);

function base(): Catalog {
  return {
    format: 'lumilex.catalog/1',
    issued_at: '2026-12-01T00:00:00Z',
    expires_at: '2026-12-10T00:00:00Z',
    sequence: 1,
    publishers: [
      { id: 'acme', name: 'Acme', verified_domain: 'acme.example' },
      { id: 'lawyer', name: 'A lawyer', verified_domain: 'lawyer.example' },
    ],
    apps: [
      {
        id: 'example.acme.notifier', kind: 'connected', publisher: 'acme', name: 'Notifier', summary: 'Notifies.',
        categories: ['integrations'], install_url: 'https://acme.example/install',
        versions: [{ version: '1.0.0', manifest_url: 'https://acme.example/lumilex.json', sha256: SHA }],
      },
      {
        id: 'example.lawyer.nlrc-2026', kind: 'content', publisher: 'lawyer', name: 'NLRC 2026', summary: 'Rule sets.',
        categories: ['deadlines'], content: { format: 'lumilex.rule-set/1', url: 'https://lawyer.example/nlrc.json', sha256: SHA },
      },
    ],
    revoked: [],
  };
}

describe('parseCatalog', () => {
  it('control: accepts a well-formed catalog', () => {
    expect(parseCatalog(base()).ok).toBe(true);
  });

  it('refuses a listing that names no listed publisher', () => {
    const c = base();
    c.apps[0] = { ...c.apps[0], publisher: 'nobody' } as CatalogConnectedEntry;
    expect(parseCatalog(c).ok).toBe(false);
  });

  it('refuses a connected app whose id is not its manifest host reversed', () => {
    const c = base();
    const e = c.apps[0] as CatalogConnectedEntry;
    c.apps[0] = { ...e, versions: [{ ...e.versions[0], manifest_url: 'https://other.example/lumilex.json' }] };
    expect(parseCatalog(c).ok).toBe(false);
  });

  it('refuses an install address off the app’s host', () => {
    const c = base();
    c.apps[0] = { ...(c.apps[0] as CatalogConnectedEntry), install_url: 'https://elsewhere.example/install' };
    expect(parseCatalog(c).ok).toBe(false);
  });

  it('refuses a duplicate id and a reserved one', () => {
    const dup = base();
    dup.apps.push(dup.apps[1]);
    expect(parseCatalog(dup).ok).toBe(false);
    const reserved = base();
    reserved.publishers.push({ id: 'lumilex', name: 'Lumilex', verified_domain: 'lumilex.co' });
    reserved.apps.push({ ...(reserved.apps[1]), id: 'co.lumilex.rules', publisher: 'lumilex' });
    expect(parseCatalog(reserved).ok).toBe(false);
  });

  it('refuses HTML in names', () => {
    const c = base();
    c.apps[1] = { ...c.apps[1], name: '<b>NLRC</b>' };
    expect(parseCatalog(c).ok).toBe(false);
  });
});

describe('revocations', () => {
  it('a listed version, or every version under *', () => {
    expect(isVersionRevoked('1.1.0', ['1.1.0'])).toBe(true);
    expect(isVersionRevoked('1.2.0', ['1.1.0'])).toBe(false);
    expect(isVersionRevoked('9.9.9', ['*'])).toBe(true);
    expect(isVersionRevoked(null, ['1.1.0'])).toBe(false);
  });

  it('merges several entries for one app', () => {
    const m = revocationsByApp({ revoked: [
      { app: 'example.acme.notifier', versions: ['1.0.0'], reason: 'first', on: '2026-12-01' },
      { app: 'example.acme.notifier', versions: ['1.1.0', '1.0.0'], reason: 'second', on: '2026-12-02' },
    ] });
    expect(m.get('example.acme.notifier')).toEqual({ versions: ['1.0.0', '1.1.0'], reason: 'first' });
  });
});

describe('catalogInstallRedirect', () => {
  it('sends the person to the app’s install page with this instance’s origin', () => {
    const e = base().apps[0] as CatalogConnectedEntry;
    expect(catalogInstallRedirect(e, 'https://firm.example.com/some/path'))
      .toBe('https://acme.example/install?lumilex=https%3A%2F%2Ffirm.example.com');
  });
});

describe('isListingRevoked', () => {
  const [connected, content] = base().apps;
  const twoVersions = {
    ...connected,
    versions: [...(connected as CatalogConnectedEntry).versions, { version: '1.1.0', manifest_url: 'https://acme.example/v11.json', sha256: SHA }],
  } as CatalogConnectedEntry;

  it('a connected listing is revoked only when every version it lists is', () => {
    expect(isListingRevoked(twoVersions, ['1.0.0'])).toBe(false);
    expect(isListingRevoked(twoVersions, ['1.0.0', '1.1.0'])).toBe(true);
    expect(isListingRevoked(twoVersions, ['*'])).toBe(true);
  });

  it('a content pack has no version: only * revokes it', () => {
    expect(isListingRevoked(content, ['*'])).toBe(true);
    expect(isListingRevoked(content, ['1.0.0'])).toBe(false);
    expect(isListingRevoked(content, [])).toBe(false);
  });
});

describe('contentPackOwner', () => {
  const entry = { publisher: 'acme' };

  it('is the proved domain, the same in every catalog', () => {
    expect(contentPackOwner({ catalogId: 'cat-a', entry, publisher: { verified_domain: 'acme.example' } }))
      .toBe(contentPackOwner({ catalogId: 'cat-b', entry, publisher: { verified_domain: 'acme.example' } }));
  });

  it('without a proved domain, one catalog’s publisher is never another’s of the same id', () => {
    const a = contentPackOwner({ catalogId: 'cat-a', entry, publisher: {} });
    const b = contentPackOwner({ catalogId: 'cat-b', entry, publisher: null });
    expect(a).toBe('cat-a:acme');
    expect(b).toBe('cat-b:acme');
    expect(a).not.toBe(b);
    expect(a).not.toBe(contentPackOwner({ catalogId: 'cat-a', entry, publisher: { verified_domain: 'acme.example' } }));
  });
});
