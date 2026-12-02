import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/tenancy/service-db', () => ({ getServiceDbForFirm: () => { throw new Error('no database in a unit test'); } }));
vi.mock('@/lib/audit', () => ({ logSystemAudit: () => undefined }));
vi.mock('@/lib/webhooks/deliver', () => ({ emitLifecycleEvent: async () => 0 }));
vi.mock('./catalog-store', () => ({ listCatalogs: async () => [] }));
vi.mock('./instance-policy', () => ({ loadPlatformSettings: async () => ({}), loadRevocations: async () => new Map() }));
vi.mock('./manifest-refresh', () => ({ tellInstallers: async () => undefined }));
vi.mock('./state', () => ({ storedManifest: () => null }));

const { catalogRowAction, resumeRefusal } = await import('./catalog-apply');

const SHA = 'a'.repeat(64);
const row = (over: Partial<{ app_version: string; manifest_sha256: string | null; verified: { manifest_sha256?: string } | null }> = {}) => ({
  app_version: '1.0.0', manifest_sha256: SHA, verified: { manifest_sha256: SHA }, ...over,
});

describe('catalogRowAction', () => {
  it('suspends a revoked version when the operator lets revocations suspend', () => {
    expect(catalogRowAction(row(), ['1.0.0'], true)).toBe('suspend');
    expect(catalogRowAction(row(), ['*'], true)).toBe('suspend');
  });

  it('leaves a revoked version running, counted, when automatic suspension is off', () => {
    expect(catalogRowAction(row(), ['1.0.0'], false)).toBe('revoked_running');
  });

  it('control: another version revoked, or none, suspends nothing', () => {
    expect(catalogRowAction(row(), ['1.1.0'], true)).toBe('none');
    expect(catalogRowAction(row(), null, true)).toBe('none');
    expect(catalogRowAction(row({ app_version: '1.1.0' }), ['1.0.0'], true)).toBe('none');
  });

  it('clears Verified when the manifest is no longer the reviewed digest', () => {
    expect(catalogRowAction(row({ manifest_sha256: 'b'.repeat(64) }), null, true)).toBe('clear_verified');
    expect(catalogRowAction(row({ verified: { manifest_sha256: 'b'.repeat(64) } }), ['1.1.0'], false)).toBe('clear_verified');
  });

  it('control: a matching digest, or no mark at all, clears nothing', () => {
    expect(catalogRowAction(row(), null, true)).toBe('none');
    expect(catalogRowAction(row({ verified: null, manifest_sha256: 'b'.repeat(64) }), null, true)).toBe('none');
  });

  it('a revocation wins over the mark: a revoked row is suspended, not merely unmarked', () => {
    expect(catalogRowAction(row({ manifest_sha256: 'b'.repeat(64) }), ['1.0.0'], true)).toBe('suspend');
  });
});

describe('resumeRefusal', () => {
  const suspended = { kind: 'connected', status: 'suspended', app_version: '1.0.0' };

  it('control: a suspended connected app nothing revokes or blocks may run again', () => {
    expect(resumeRefusal(suspended, false, null)).toBeNull();
    expect(resumeRefusal(suspended, false, ['1.1.0'])).toBeNull();
  });

  it('is refused while a trusted catalog revokes the version it runs, or every version', () => {
    expect(resumeRefusal(suspended, false, ['1.0.0'])).toBe('app_revoked');
    expect(resumeRefusal(suspended, false, ['*'])).toBe('app_revoked');
  });

  it('is refused while the instance blocks the app, before the revocation is read', () => {
    expect(resumeRefusal(suspended, true, null)).toBe('blocked_by_operator');
    expect(resumeRefusal(suspended, true, ['1.0.0'])).toBe('blocked_by_operator');
  });

  it('resumes only what is suspended, and only a connected app', () => {
    for (const status of ['active', 'needs_reconsent', 'removed']) {
      expect(resumeRefusal({ ...suspended, status }, false, null)).toBe('not_suspended');
    }
    for (const kind of ['builtin', 'internal', 'content']) {
      expect(resumeRefusal({ ...suspended, kind }, false, null)).toBe('not_connected');
    }
  });
});
