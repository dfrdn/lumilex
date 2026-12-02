import { describe, expect, it } from 'vitest';
import { checkInternalSpec, internalConsentDocument, isInternalAppId, specFromDocument } from './internal';
import { consentHash } from './consent-hash';
import { browserConsentHash } from './consent-hash-browser';
import { diffConsent } from './consent';

const input = {
  name: '  Docket sync ',
  scopes: ['tasks:write', 'matters:read', 'tasks:read', 'matters:read'],
  role: 'lawyer' as const,
  disclosure: 'Our own case-management server at the office',
};

describe('internal apps', () => {
  it('normalises a spec: trimmed, scopes sorted and de-duplicated', () => {
    const r = checkInternalSpec(input);
    expect(r.ok && r.spec).toMatchObject({ name: 'Docket sync', scopes: ['matters:read', 'tasks:read', 'tasks:write'] });
  });

  it('refuses scopes no app may hold, and suggestions from a firm’s own app', () => {
    for (const scopes of [['settings:read'], ['audit:read'], ['expenses:read'], ['proposals:write'], ['tasks:delete'], []]) {
      expect(checkInternalSpec({ ...input, scopes }).ok, scopes.join()).toBe(false);
    }
  });

  it('never acts as a partner', () => {
    expect(checkInternalSpec({ ...input, role: 'partner' }).ok).toBe(false);
    expect(checkInternalSpec({ ...input, role: 'super_user' }).ok).toBe(false);
  });

  it('needs to say where the data goes', () => {
    expect(checkInternalSpec({ ...input, disclosure: '' }).ok).toBe(false);
  });

  it('takes an event only with the scope to read what it is about', () => {
    expect(checkInternalSpec({ ...input, eventTypes: ['task.created'] }).ok).toBe(true);
    expect(checkInternalSpec({ ...input, eventTypes: ['invoice.sent'] }).ok).toBe(false);
    expect(checkInternalSpec({ ...input, eventTypes: ['made.up'] }).ok).toBe(false);
  });

  it('round-trips through its consent document', () => {
    const r = checkInternalSpec({ ...input, webhookHosts: ['Hooks.Example.com'], eventTypes: ['task.created'] });
    if (!r.ok) throw new Error(r.problems.join());
    expect(specFromDocument(internalConsentDocument(r.spec))).toEqual(r.spec);
    expect(r.spec.webhookHosts).toEqual(['hooks.example.com']);
  });

  it('hashes the same in the browser as on the server', async () => {
    const r = checkInternalSpec(input);
    if (!r.ok) throw new Error(r.problems.join());
    const doc = internalConsentDocument(r.spec);
    expect(await browserConsentHash(doc)).toBe(consentHash(doc));
  });

  it('reads an added scope as widening, and a removed one as not', () => {
    const a = checkInternalSpec(input);
    const b = checkInternalSpec({ ...input, scopes: ['matters:read'] });
    if (!a.ok || !b.ok) throw new Error('spec');
    expect(diffConsent(internalConsentDocument(b.spec), internalConsentDocument(a.spec)).widens).toBe(true);
    expect(diffConsent(internalConsentDocument(a.spec), internalConsentDocument(b.spec)).widens).toBe(false);
  });

  it('knows its own ids, and only those', () => {
    expect(isInternalAppId('internal.123e4567-e89b-42d3-a456-426614174000')).toBe(true);
    for (const id of ['internal.x', 'drafting', 'com.acme.app', 'internal.123E4567-E89B-42D3-A456-426614174000']) {
      expect(isInternalAppId(id), id).toBe(false);
    }
  });
});
