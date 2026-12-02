import { describe, expect, it } from 'vitest';
import type { AppManifest, Disclosure } from './manifest';
import {
  canonicalConsentJson, consentDocument, consentState, diffConsent, disclosureGranted, effectiveGrant,
  grantOnConsent, grantWithDisclosure,
} from './consent';
import { consentHash } from './consent-hash';
import { installUnit } from './install-unit';
import { GRANDFATHERED_ON } from './registry';

const ANTHROPIC: Disclosure = { id: 'model', to: 'Anthropic (Claude)', what: 'The pleading.', since: GRANDFATHERED_ON };
const MAIL: Disclosure = { id: 'mail', to: 'Resend', what: 'A client report.', since: GRANDFATHERED_ON, gate: 'call' };

function app(over: Partial<AppManifest>): AppManifest {
  return {
    id: 'x', name: 'X', kind: 'builtin', category: 'drafting', icon: (() => null) as unknown as AppManifest['icon'],
    description: '', pages: [], uses: ['files'], sendsOut: [ANTHROPIC], ...over,
  };
}

describe('consentDocument', () => {
  it('names every app in a shared-key unit and says so', () => {
    const doc = consentDocument(installUnit('affidavit-review'));
    expect(doc.apps.map((a) => a.id).sort()).toEqual(['affidavit-review', 'document-analysis']);
    expect(doc.notes.join(' ')).toMatch(/installed and removed together/);
    expect(doc.disclosures.map((d) => d.id).sort()).toEqual(['anthropic-affidavit', 'anthropic-analysis']);
  });

  it('says nothing about sharing for a unit of one', () => {
    expect(consentDocument(installUnit('drafting')).notes).toEqual([]);
  });
});

describe('the hash', () => {
  it('ignores key and array order, and nothing else', () => {
    expect(canonicalConsentJson({ b: [2, 1], a: { d: 1, c: 2 } })).toBe(canonicalConsentJson({ a: { c: 2, d: 1 }, b: [1, 2] }));
    const doc = consentDocument([app({})]);
    const reordered = { ...doc, uses: [...doc.uses].reverse(), apps: [...doc.apps] };
    expect(consentHash(reordered)).toBe(consentHash(doc));
    const reworded = consentDocument([app({ sendsOut: [{ ...ANTHROPIC, what: 'The pleading and its exhibits.' }] })]);
    expect(consentHash(reworded)).not.toBe(consentHash(doc));
    expect(consentHash(doc)).toMatch(/^sha256:[0-9a-f]{64}$/);
  });
});

describe('diffConsent', () => {
  it('reports a new recipient and a changed one as widening', () => {
    const before = consentDocument([app({})]);
    const after = consentDocument([app({ sendsOut: [{ ...ANTHROPIC, location: 'Outside the Philippines' }, MAIL] })]);
    const diff = diffConsent(before, after);
    expect(diff.addedDisclosures.map((d) => d.id)).toEqual(['mail']);
    expect(diff.changedDisclosures.map((c) => c.after.id)).toEqual(['model']);
    expect(diff.widens).toBe(true);
  });

  it('does not count narrowing as widening', () => {
    const before = consentDocument([app({ sendsOut: [ANTHROPIC, MAIL], uses: ['files', 'matters'] })]);
    const after = consentDocument([app({})]);
    const diff = diffConsent(before, after);
    expect(diff.removedDisclosures.map((d) => d.id)).toEqual(['mail']);
    expect(diff.removedUses).toEqual(['matters']);
    expect(diff.widens).toBe(false);
  });
});

describe('grants', () => {
  const migrated = { origin: 'migrated' as const, grantedDisclosures: null };

  it('grandfathers an installation carried over from the operator’s switch', () => {
    expect(consentState([ANTHROPIC], migrated)).toBe('ok');
    expect(disclosureGranted(migrated, [ANTHROPIC, MAIL], MAIL)).toBe(true);
  });

  it('does not grandfather a disclosure dated after the carry-over', () => {
    const later = { ...ANTHROPIC, id: 'new-recipient', since: '2027-01-15' };
    expect(consentState([ANTHROPIC, later], migrated)).toBe('needs_reconsent');
    expect(effectiveGrant(migrated, [ANTHROPIC, later]).map((d) => d.id)).toEqual(['model']);
  });

  it('needs re-consent when an install-gated disclosure changes what or where', () => {
    const granted = { origin: 'consent' as const, grantedDisclosures: [ANTHROPIC] };
    expect(consentState([ANTHROPIC], granted)).toBe('ok');
    expect(consentState([{ ...ANTHROPIC, what: 'The pleading and the client file.' }], granted)).toBe('needs_reconsent');
    expect(consentState([{ ...ANTHROPIC, location: 'Outside the Philippines' }], granted)).toBe('needs_reconsent');
  });

  it('never needs re-consent for a call-gated disclosure', () => {
    const granted = { origin: 'consent' as const, grantedDisclosures: [ANTHROPIC] };
    expect(consentState([ANTHROPIC, MAIL], granted)).toBe('ok');
    expect(disclosureGranted(granted, [ANTHROPIC, MAIL], MAIL)).toBe(false);
  });

  it('grants install disclosures on consent and keeps call grants that still hold', () => {
    expect(grantOnConsent([ANTHROPIC, MAIL], null).map((d) => d.id)).toEqual(['model']);
    const withMail = { origin: 'consent' as const, grantedDisclosures: [ANTHROPIC, MAIL] };
    expect(grantOnConsent([ANTHROPIC, MAIL], withMail).map((d) => d.id)).toEqual(['model', 'mail']);
    const changedMail = { ...MAIL, to: 'Another mail service' };
    expect(grantOnConsent([ANTHROPIC, changedMail], withMail).map((d) => d.id)).toEqual(['model']);
  });

  it('adds one disclosure to an explicit grant, writing a grandfathered grant out', () => {
    const grant = grantWithDisclosure([ANTHROPIC, MAIL], migrated, MAIL);
    expect(grant.map((d) => d.id).sort()).toEqual(['mail', 'model']);
  });
});
