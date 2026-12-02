import { describe, expect, it } from 'vitest';
import { catalogFirmView, catalogStart } from './catalog-view';
import { flattenListings, matchConnectedListing, type CachedCatalog } from './catalog-store';
import { provenanceFor } from './catalog-provenance';
import { contentPackSummary, parseContentPack } from './catalog-content';
import type { Catalog } from './catalog';

const SHA = 'd'.repeat(64);
const OTHER = 'e'.repeat(64);
const TODAY = '2026-12-08';

function catalog(): Catalog {
  return {
    format: 'lumilex.catalog/1', issued_at: '2026-12-01T00:00:00Z', expires_at: '2026-12-10T00:00:00Z', sequence: 3,
    publishers: [
      { id: 'acme', name: 'Acme', verified_domain: 'acme.example' },
      { id: 'lawyer', name: 'A lawyer' },
    ],
    apps: [
      {
        id: 'example.acme.notifier', kind: 'connected', publisher: 'acme', name: 'Notifier', summary: 'Notifies.',
        categories: ['integrations'], install_url: 'https://acme.example/install',
        versions: [
          { version: '1.1.0', manifest_url: 'https://acme.example/v1.1.json', sha256: OTHER },
          { version: '1.2.0', manifest_url: 'https://acme.example/lumilex.json', sha256: SHA },
        ],
        verified: { by: 'Lumilex', on: '2026-11-01', expires: '2027-11-01', review: 'security-review-v1', manifest_sha256: SHA },
      },
      {
        id: 'example.lawyer.nlrc', kind: 'content', publisher: 'lawyer', name: 'NLRC', summary: 'Rule sets.', categories: [],
        content: { format: 'lumilex.rule-set/1', url: 'https://lawyer.example/nlrc.json', sha256: SHA },
        verified: { by: 'Lumilex', on: '2026-11-01', expires: '2027-11-01', review: 'content-review-v1', content_sha256: SHA },
      },
    ],
    revoked: [],
  };
}

const cached = (id: string, c: Catalog): CachedCatalog => ({ catalogId: id, catalogName: `Catalog ${id}`, catalog: c, expiresAt: c.expires_at });
const ctx = (over: Partial<Parameters<typeof catalogFirmView>[1]> = {}) => ({
  today: TODAY, connectedAvailable: true, blocked: new Set<string>(), installedIds: new Set<string>(), revocations: new Map(), ...over,
});

describe('catalogFirmView', () => {
  const listings = flattenListings([cached('a', catalog())]);

  it('lists what the firm does not have, with the review when it covers a listed version', () => {
    const v = catalogFirmView(listings, ctx());
    expect(v.items.map((i) => i.id)).toEqual(['example.lawyer.nlrc', 'example.acme.notifier']);
    const notifier = v.items.find((i) => i.kind === 'connected')!;
    expect(notifier.verified?.version).toBe('1.2.0');
    expect(notifier.unavailable).toBeNull();
  });

  it('shows no Verified for a publisher whose domain is not proved', () => {
    const pack = catalogFirmView(listings, ctx()).items.find((i) => i.kind === 'content')!;
    expect(pack.verified).toBeNull();
  });

  it('sets installed ones apart and drops blocked ones', () => {
    const v = catalogFirmView(listings, ctx({ installedIds: new Set(['example.acme.notifier']), blocked: new Set(['example.lawyer.nlrc']) }));
    expect(v.items).toEqual([]);
    expect(v.installed.map((i) => i.id)).toEqual(['example.acme.notifier']);
    const hubBlocked = catalogFirmView(listings, ctx({ blocked: new Set(['connected-apps']) }));
    expect(hubBlocked.items.map((i) => i.id)).toEqual(['example.lawyer.nlrc']);
  });

  it('marks revoked versions, and an app whose every version is revoked as unavailable', () => {
    const some = catalogFirmView(listings, ctx({ revocations: new Map([['example.acme.notifier', { appId: 'example.acme.notifier', versions: ['1.1.0'], reason: 'leak', catalogId: 'a' }]]) }));
    const n = some.items.find((i) => i.kind === 'connected')!;
    expect(n.versions.map((x) => x.revoked)).toEqual([true, false]);
    expect(n.unavailable).toBeNull();
    const all = catalogFirmView(listings, ctx({ revocations: new Map([['example.acme.notifier', { appId: 'example.acme.notifier', versions: ['*'], reason: 'leak', catalogId: 'a' }]]) }));
    expect(all.items.find((i) => i.kind === 'connected')!.unavailable).toBe('revoked');
  });

  it('a connected app is unavailable to a firm without Connected apps; a content pack is not', () => {
    const v = catalogFirmView(listings, ctx({ connectedAvailable: false }));
    expect(v.items.find((i) => i.kind === 'connected')!.unavailable).toBe('connected_apps_off');
    expect(v.items.find((i) => i.kind === 'content')!.unavailable).toBeNull();
  });

  it('the earliest-added catalog wins an id two catalogs list', () => {
    const second = catalog();
    second.apps[1] = { ...second.apps[1], name: 'Impostor' };
    const merged = flattenListings([cached('a', catalog()), cached('b', second)]);
    expect(merged.filter((l) => l.entry.id === 'example.lawyer.nlrc').map((l) => l.catalogId)).toEqual(['a']);
  });
});

describe('catalogStart', () => {
  const connected = { kind: 'connected' as const, unavailable: null };
  const content = { kind: 'content' as const, unavailable: null };

  it('a partner installs either kind; a lawyer only with no active partner', () => {
    expect(catalogStart(connected, { role: 'partner', activePartners: 1 }).canStart).toBe(true);
    expect(catalogStart(content, { role: 'partner', activePartners: 1 }).canStart).toBe(true);
    expect(catalogStart(content, { role: 'lawyer', activePartners: 1 }).canStart).toBe(false);
    expect(catalogStart(content, { role: 'lawyer', activePartners: 0 }).canStart).toBe(true);
  });

  it('an admin starts a connected app as a request, never a content pack', () => {
    expect(catalogStart(connected, { role: 'admin', activePartners: 1 })).toMatchObject({ canStart: true, label: 'Ask a partner to approve' });
    expect(catalogStart(content, { role: 'admin', activePartners: 1 }).canStart).toBe(false);
    expect(catalogStart(connected, { role: 'finance', activePartners: 1 }).canStart).toBe(false);
  });

  it('nothing starts when it is revoked or the firm lacks Connected apps', () => {
    expect(catalogStart({ kind: 'connected', unavailable: 'revoked' }, { role: 'partner', activePartners: 1 }).canStart).toBe(false);
    expect(catalogStart({ kind: 'connected', unavailable: 'connected_apps_off' }, { role: 'partner', activePartners: 1 }).canStart).toBe(false);
  });
});

describe('provenanceFor', () => {
  const listings = flattenListings([cached('a', catalog())]);

  it('names the catalog and the review when the approved digest is the reviewed one', () => {
    const p = provenanceFor(listings, 'example.acme.notifier', 'https://acme.example/lumilex.json', SHA, TODAY);
    expect(p).toMatchObject({ catalogId: 'a', verified: { by: 'Lumilex', domain: 'acme.example' } });
  });

  it('names the catalog without a review for a listed but unreviewed version', () => {
    const p = provenanceFor(listings, 'example.acme.notifier', 'https://acme.example/v1.1.json', OTHER, TODAY);
    expect(p).toMatchObject({ catalogId: 'a', verified: null });
  });

  it('is nothing for a digest the catalog does not list, or an address it does not', () => {
    expect(provenanceFor(listings, 'example.acme.notifier', 'https://acme.example/lumilex.json', OTHER, TODAY)).toBeNull();
    expect(provenanceFor(listings, 'example.acme.notifier', 'https://acme.example/other.json', SHA, TODAY)).toBeNull();
    expect(matchConnectedListing(listings, 'example.lawyer.nlrc', 'https://lawyer.example/nlrc.json')).toBeNull();
  });
});

describe('content packs', () => {
  const set = (id: string, checked = true) => ({
    format: 'lumilex.rule-set/1', id, version: '1', name: `Set ${id}`, triggerEventLabel: 'Receipt of the decision',
    applicableMatterTypes: ['Labor'], sources: [{ instrument: 'NLRC Rules', title: '2011 NLRC Rules of Procedure' }],
    contributors: [], checkedBy: checked ? [{ name: 'A. Reviewer', on: '2026-11-01', against: 'official edition' }] : [],
    deadlines: [{ id: 'appeal', label: 'Appeal', legalBasis: 'Rule VI', daysFromTrigger: 10, calendarType: 'calendar', entityType: 'deliverable', isReglementary: true }],
  });

  it('reads an array of rule sets, or one', () => {
    expect(parseContentPack([set('nlrc_appeal'), set('nlrc_mr')])).toMatchObject({ ok: true });
    expect(parseContentPack(set('nlrc_appeal'))).toMatchObject({ ok: true });
  });

  it('refuses an empty pack, a duplicate id, and a set nobody checked', () => {
    expect(parseContentPack([]).ok).toBe(false);
    expect(parseContentPack([set('nlrc_appeal'), set('nlrc_appeal')]).ok).toBe(false);
    expect(parseContentPack([set('nlrc_appeal', false)]).ok).toBe(false);
  });

  it('says who checked what against what', () => {
    const parsed = parseContentPack([set('nlrc_appeal'), set('nlrc_mr')]);
    if (!parsed.ok) throw new Error('control failed');
    expect(contentPackSummary(parsed.sets, 'A lawyer'))
      .toBe('Adds 2 deadline rule sets from A lawyer, checked by A. Reviewer against the official edition of NLRC Rules.');
  });
});
