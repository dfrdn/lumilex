import { describe, expect, it } from 'vitest';
import { generateKeyPairSync, sign } from 'node:crypto';
import { parseCatalogKey, verifiedMark, verifyCatalog, type CatalogKey } from './catalog-verify';
import type { Catalog, CatalogConnectedEntry } from './catalog';

const NOW = new Date('2026-12-08T00:00:00Z');
const DAY = 24 * 60 * 60 * 1000;
const SHA = 'a'.repeat(64);

function keypair(kid: string) {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const key: CatalogKey = { kid, ed25519_spki_b64: publicKey.export({ format: 'der', type: 'spki' }).toString('base64') };
  return { key, privateKey };
}

function catalog(over: Partial<Catalog> = {}): Catalog {
  return {
    format: 'lumilex.catalog/1',
    issued_at: new Date(NOW.getTime() - DAY).toISOString(),
    expires_at: new Date(NOW.getTime() + 7 * DAY).toISOString(),
    sequence: 42,
    publishers: [{ id: 'acme', name: 'Acme', verified_domain: 'acme.example' }],
    apps: [{
      id: 'example.acme.hearing-notifier', kind: 'connected', publisher: 'acme', name: 'Hearing notifier',
      summary: 'Tells a channel about hearings.', categories: ['integrations'],
      install_url: 'https://acme.example/install',
      versions: [{ version: '1.2.0', manifest_url: 'https://acme.example/lumilex.json', sha256: SHA }],
      verified: { by: 'Lumilex', on: '2026-11-01', expires: '2027-11-01', review: 'security-review-v1', manifest_sha256: SHA },
    }],
    revoked: [],
    ...over,
  };
}

function signed(c: unknown, privateKey: ReturnType<typeof keypair>['privateKey'], kid: string) {
  const bytes = Buffer.from(JSON.stringify(c));
  return { bytes, sig: JSON.stringify({ kid, sig: sign(null, bytes, privateKey).toString('base64') }) };
}

describe('verifyCatalog', () => {
  const a = keypair('k1');
  const opts = { lastSequence: 41, now: NOW };

  it('control: accepts a catalog signed with a pinned key, newer and in date', () => {
    const { bytes, sig } = signed(catalog(), a.privateKey, 'k1');
    const v = verifyCatalog(bytes, sig, [a.key], opts);
    expect(v.ok).toBe(true);
    if (v.ok) {
      expect(v.kid).toBe('k1');
      expect(v.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(v.unchanged).toBe(false);
    }
  });

  it('refuses a flipped byte', () => {
    const { bytes, sig } = signed(catalog(), a.privateKey, 'k1');
    const tampered = Buffer.from(bytes);
    tampered[tampered.indexOf('Acme')] ^= 0x01;
    expect(verifyCatalog(tampered, sig, [a.key], opts)).toMatchObject({ ok: false, reason: 'bad_signature' });
  });

  it('refuses a key the operator did not pin, and a pinned kid with another key', () => {
    const b = keypair('k2');
    const { bytes, sig } = signed(catalog(), b.privateKey, 'k2');
    expect(verifyCatalog(bytes, sig, [a.key], opts)).toMatchObject({ ok: false, reason: 'unknown_kid' });
    const forged = signed(catalog(), b.privateKey, 'k1');
    expect(verifyCatalog(forged.bytes, forged.sig, [a.key], opts)).toMatchObject({ ok: false, reason: 'bad_signature' });
  });

  it('accepts any of several pinned keys (rotation)', () => {
    const b = keypair('k2');
    const { bytes, sig } = signed(catalog(), b.privateKey, 'k2');
    expect(verifyCatalog(bytes, sig, [a.key, b.key], opts).ok).toBe(true);
  });

  it('refuses a malformed signature file', () => {
    const { bytes } = signed(catalog(), a.privateKey, 'k1');
    expect(verifyCatalog(bytes, 'not json', [a.key], opts)).toMatchObject({ reason: 'malformed_signature' });
    expect(verifyCatalog(bytes, JSON.stringify({ kid: 'k1', sig: 'AAAA' }), [a.key], opts)).toMatchObject({ reason: 'malformed_signature' });
    expect(verifyCatalog(bytes, JSON.stringify({ kid: 'k1' }), [a.key], opts)).toMatchObject({ reason: 'malformed_signature' });
  });

  it('refuses an older or equal sequence (rollback)', () => {
    const older = signed(catalog({ sequence: 40 }), a.privateKey, 'k1');
    expect(verifyCatalog(older.bytes, older.sig, [a.key], opts)).toMatchObject({ ok: false, reason: 'rollback' });
    const same = signed(catalog({ sequence: 41 }), a.privateKey, 'k1');
    expect(verifyCatalog(same.bytes, same.sig, [a.key], opts)).toMatchObject({ ok: false, reason: 'rollback' });
  });

  it('accepts the same catalog again, byte for byte, as unchanged', () => {
    const { bytes, sig } = signed(catalog(), a.privateKey, 'k1');
    const first = verifyCatalog(bytes, sig, [a.key], opts);
    if (!first.ok) throw new Error('control failed');
    const again = verifyCatalog(bytes, sig, [a.key], { lastSequence: 42, lastSha256: first.sha256, now: NOW });
    expect(again).toMatchObject({ ok: true, unchanged: true });
    const other = signed(catalog({ revoked: [{ app: 'example.acme.hearing-notifier', versions: ['1.2.0'], reason: 'x', on: '2026-12-01' }] }), a.privateKey, 'k1');
    expect(verifyCatalog(other.bytes, other.sig, [a.key], { lastSequence: 42, lastSha256: first.sha256, now: NOW }))
      .toMatchObject({ ok: false, reason: 'rollback' });
  });

  it('refuses an expired catalog, and one whose expiry is too far out (freeze)', () => {
    const expired = signed(catalog({ expires_at: new Date(NOW.getTime() - 1000).toISOString() }), a.privateKey, 'k1');
    expect(verifyCatalog(expired.bytes, expired.sig, [a.key], opts)).toMatchObject({ ok: false, reason: 'expired' });
    const frozen = signed(catalog({ expires_at: new Date(NOW.getTime() + 15 * DAY).toISOString() }), a.privateKey, 'k1');
    expect(verifyCatalog(frozen.bytes, frozen.sig, [a.key], opts)).toMatchObject({ ok: false, reason: 'frozen' });
    const edge = signed(catalog({ expires_at: new Date(NOW.getTime() + 14 * DAY).toISOString() }), a.privateKey, 'k1');
    expect(verifyCatalog(edge.bytes, edge.sig, [a.key], opts).ok).toBe(true);
  });

  it('refuses a catalog issued in the future', () => {
    const future = signed(catalog({ issued_at: new Date(NOW.getTime() + DAY).toISOString() }), a.privateKey, 'k1');
    expect(verifyCatalog(future.bytes, future.sig, [a.key], opts)).toMatchObject({ ok: false, reason: 'from_the_future' });
  });

  it('refuses a signed document that is not a valid catalog', () => {
    const notJson = Buffer.from('not json at all');
    const sig = JSON.stringify({ kid: 'k1', sig: sign(null, notJson, a.privateKey).toString('base64') });
    expect(verifyCatalog(notJson, sig, [a.key], opts)).toMatchObject({ ok: false, reason: 'not_json' });
    const bad = signed({ ...catalog(), extra: true }, a.privateKey, 'k1');
    expect(verifyCatalog(bad.bytes, bad.sig, [a.key], opts)).toMatchObject({ ok: false, reason: 'invalid' });
  });

  it('refuses a listing whose id does not begin with its publisher’s verified domain', () => {
    const c = catalog();
    const entry = c.apps[0] as CatalogConnectedEntry;
    const impostor = catalog({ apps: [{ ...entry, id: 'example.other.hearing-notifier' }] });
    const s = signed(impostor, a.privateKey, 'k1');
    const v = verifyCatalog(s.bytes, s.sig, [a.key], opts);
    expect(v).toMatchObject({ ok: false, reason: 'invalid' });
  });
});

describe('parseCatalogKey', () => {
  it('reads an Ed25519 SPKI key and refuses anything else', () => {
    expect(parseCatalogKey(keypair('x').key.ed25519_spki_b64)).not.toBeNull();
    const rsa = generateKeyPairSync('rsa', { modulusLength: 1024 }).publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
    expect(parseCatalogKey(rsa)).toBeNull();
    expect(parseCatalogKey('not base64 at all!')).toBeNull();
    expect(parseCatalogKey('')).toBeNull();
  });
});

describe('verifiedMark', () => {
  const entry = catalog().apps[0];
  const publisher = { id: 'acme', name: 'Acme', verified_domain: 'acme.example' };
  const today = '2026-12-08';

  it('control: the reviewed digest, a verified publisher and an unexpired review', () => {
    expect(verifiedMark({ entry, publisher, fetchedSha: SHA, today })).toBe(true);
  });

  it('is false when the fetched manifest is not the one reviewed', () => {
    expect(verifiedMark({ entry, publisher, fetchedSha: 'b'.repeat(64), today })).toBe(false);
    expect(verifiedMark({ entry, publisher, fetchedSha: null, today })).toBe(false);
  });

  it('is false for a publisher whose domain is not verified, or with no review', () => {
    expect(verifiedMark({ entry, publisher: { id: 'acme', name: 'Acme' }, fetchedSha: SHA, today })).toBe(false);
    expect(verifiedMark({ entry: { ...entry, verified: undefined }, publisher, fetchedSha: SHA, today })).toBe(false);
  });

  it('is false once the review has expired', () => {
    expect(verifiedMark({ entry, publisher, fetchedSha: SHA, today: '2027-11-02' })).toBe(false);
  });
});
