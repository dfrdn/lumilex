import { describe, expect, it } from 'vitest';
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { mintContextToken, readContextToken, recordTypeOf, viewerPseudonym, CONTEXT_TOKEN_SECONDS } from './context-token';
import { parseSigningKey } from './signing-key';
import { signCompactJws } from './jws';

const pkcs8 = () => generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64');
const signer = parseSigningKey(pkcs8());
const otherSigner = parseSigningKey(pkcs8());
const key = randomBytes(32);
const ISSUER = 'https://lumilex.example.com';
const NOW = 1_800_000_000;

const input = {
  firmId: 'f-1',
  installation: { id: 'inst-1', appId: 'com.example.panels.notes' },
  viewerPersonId: 'user-1',
  record: { type: 'matter' as const, id: 'matter-1' },
  purpose: 'panel' as const,
};
const mint = (over: Partial<typeof input> = {}, now = NOW) =>
  mintContextToken({ ...input, ...over }, { signer, issuer: ISSUER, integrationKey: key, now }).token;
const read = (token: string, now = NOW + 10, jwks = { keys: [signer.publicJwk] }) =>
  readContextToken(token, { jwks, issuer: ISSUER, integrationKey: key, now });

describe('a panel context', () => {
  it('reads back what it was made with, for its app, and seals who is looking', () => {
    const r = read(mint());
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.claims.aud).toBe('com.example.panels.notes');
    expect(r.claims.iss).toBe(ISSUER);
    expect(r.claims.rec).toEqual({ type: 'matter', id: 'matter-1' });
    expect(r.claims.exp - r.claims.iat).toBe(CONTEXT_TOKEN_SECONDS);
    expect(r.viewer).toEqual({ firmId: 'f-1', installationId: 'inst-1', personId: 'user-1' });
    // The app sees neither the person nor the firm.
    const payload = Buffer.from(mint().split('.')[1], 'base64url').toString('utf8');
    expect(payload).not.toContain('user-1');
    expect(payload).not.toContain('f-1');
  });

  it('expires five minutes after it is made', () => {
    expect(read(mint(), NOW + CONTEXT_TOKEN_SECONDS - 1).ok).toBe(true);
    const late = read(mint(), NOW + CONTEXT_TOKEN_SECONDS + 1);
    expect(late.ok === false && late.reason).toBe('expired');
  });

  it('is refused when signed by any key but the instance’s, and taken with the previous one during a rotation', () => {
    const forged = mintContextToken(input, { signer: otherSigner, issuer: ISSUER, integrationKey: key, now: NOW }).token;
    const r = read(forged);
    expect(r.ok === false && r.reason).toBe('unknown_kid');
    expect(read(forged, NOW + 10, { keys: [signer.publicJwk, otherSigner.publicJwk] }).ok).toBe(true);
  });

  it('is refused when its claims are altered, even re-signed with a key it names', () => {
    const [h, p] = mint().split('.');
    const claims = JSON.parse(Buffer.from(p, 'base64url').toString('utf8'));
    const tampered = `${h}.${Buffer.from(JSON.stringify({ ...claims, rec: { type: 'matter', id: 'matter-2' } })).toString('base64url')}.${mint().split('.')[2]}`;
    expect(read(tampered).ok).toBe(false);
    const resigned = signCompactJws({ ...claims, ins: 'inst-2' }, signer.privateKey, signer.kid);
    const r = read(resigned);
    expect(r.ok === false && r.reason).toBe('viewer_unreadable');
  });

  it('is refused for another issuer, and when its sealed viewer was made under another key', () => {
    expect(readContextToken(mint(), { jwks: { keys: [signer.publicJwk] }, issuer: 'https://other.example.com', integrationKey: key, now: NOW + 1 }).ok).toBe(false);
    const r = readContextToken(mint(), { jwks: { keys: [signer.publicJwk] }, issuer: ISSUER, integrationKey: randomBytes(32), now: NOW + 1 });
    expect(r.ok === false && r.reason).toBe('viewer_unreadable');
  });
});

describe('the viewer’s pseudonym', () => {
  it('is the same for one person within one installation, and different across installations and people', () => {
    expect(viewerPseudonym('inst-1', 'user-1', key)).toBe(viewerPseudonym('inst-1', 'user-1', key));
    expect(viewerPseudonym('inst-1', 'user-1', key)).not.toBe(viewerPseudonym('inst-2', 'user-1', key));
    expect(viewerPseudonym('inst-1', 'user-1', key)).not.toBe(viewerPseudonym('inst-1', 'user-2', key));
    expect(viewerPseudonym('inst-1', 'user-1', key)).not.toContain('user-1');
  });

  it('is what the context carries as its subject', () => {
    const r = read(mint());
    expect(r.ok && r.claims.sub).toBe(viewerPseudonym('inst-1', 'user-1', key));
  });
});

describe('a location’s record', () => {
  it('names subjects by kind', () => {
    expect(recordTypeOf('subject:trademark')).toEqual({ type: 'subject', subject_type: 'trademark' });
    expect(recordTypeOf('deliverable')).toEqual({ type: 'deliverable' });
  });
});
