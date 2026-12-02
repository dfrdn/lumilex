import { describe, expect, it } from 'vitest';
import type { InstallationGrant } from './consent';
import { consentDocument } from './consent';
import { featureBlocked, featureConsent } from './feature-consent';
import { appsOnFeature } from './install-unit';

const disclosuresOf = (key: Parameters<typeof appsOnFeature>[0]) => consentDocument(appsOnFeature(key)).disclosures;

const consented = (key: Parameters<typeof appsOnFeature>[0]): InstallationGrant => ({
  origin: 'consent',
  grantedDisclosures: disclosuresOf(key),
});

const migrated: InstallationGrant = { origin: 'migrated', grantedDisclosures: null };

describe('featureConsent', () => {
  it('fails closed when the switch has no installation behind it', () => {
    expect(featureConsent('drafting', new Map())).toBe('needs_reconsent');
  });

  it('is ok for an installation carried over from the operator’s switch', () => {
    expect(featureConsent('drafting', new Map([['drafting', migrated]]))).toBe('ok');
  });

  it('is ok when the grant matches what the app sends out now', () => {
    expect(featureConsent('portal', new Map([['client-portal', consented('portal')]]))).toBe('ok');
  });

  it('needs every app on a shared key installed', () => {
    const both = new Map([
      ['document-analysis', consented('ai_analysis')],
      ['affidavit-review', consented('ai_analysis')],
    ]);
    expect(featureConsent('ai_analysis', both)).toBe('ok');
    both.delete('affidavit-review');
    expect(featureConsent('ai_analysis', both)).toBe('needs_reconsent');
  });

  it('needs approval again when an install-gated disclosure changed since the grant', () => {
    const [portalClients, ...rest] = disclosuresOf('portal');
    const stale: InstallationGrant = {
      origin: 'consent',
      grantedDisclosures: [{ ...portalClients, what: 'Their matters.' }, ...rest],
    };
    expect(featureConsent('portal', new Map([['client-portal', stale]]))).toBe('needs_reconsent');
  });

  it('needs approval again on an empty grant', () => {
    const empty: InstallationGrant = { origin: 'consent', grantedDisclosures: [] };
    expect(featureConsent('portal', new Map([['client-portal', empty]]))).toBe('needs_reconsent');
  });
});

describe('featureBlocked', () => {
  it('blocks the whole key when only one of its apps is blocked', () => {
    expect(featureBlocked('ai_analysis', new Map([['affidavit-review', {}]]))).toBe(true);
    expect(featureBlocked('ai_analysis', new Map([['document-analysis', {}]]))).toBe(true);
  });

  it('leaves a key alone when the blocked app is on another key', () => {
    expect(featureBlocked('ai_analysis', new Map([['drafting', {}]]))).toBe(false);
    expect(featureBlocked('drafting', new Map())).toBe(false);
  });
});
