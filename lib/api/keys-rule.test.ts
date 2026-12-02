import { describe, expect, it } from 'vitest';
import type { UserRole } from '@/lib/queries/team';
import { decideKeyChange, type KeyAction } from './keys-rule';

const ask = (
  action: KeyAction,
  role: UserRole,
  { partners = 1, status = 'active', kind = 'internal', active = true } = {},
) => decideKeyChange({ action, actor: { role, active }, firm: { activePartners: partners }, installation: { kind, status } });

describe('decideKeyChange', () => {
  it('lets a partner, an admin and super_user make, see and revoke keys', () => {
    for (const role of ['partner', 'admin', 'super_user'] as const) {
      for (const action of ['create', 'list', 'revoke'] as const) expect(ask(action, role).ok, `${role} ${action}`).toBe(true);
    }
  });

  it('lets a lawyer only when the firm has no active partner', () => {
    expect(ask('create', 'lawyer')).toMatchObject({ ok: false, reason: 'role_cannot_manage_keys' });
    expect(ask('create', 'lawyer', { partners: 0 }).ok).toBe(true);
  });

  it('refuses finance and the liaison roles', () => {
    for (const role of ['finance', 'liaison_officer', 'chief_liaison_officer'] as const) {
      expect(ask('revoke', role)).toMatchObject({ ok: false, reason: 'role_cannot_manage_keys' });
    }
  });

  it('gives no key to an app that is not installed, but always lets one be revoked', () => {
    for (const status of ['suspended', 'removed', 'needs_reconsent']) {
      expect(ask('create', 'partner', { status })).toMatchObject({ ok: false, reason: 'not_installed' });
      expect(ask('revoke', 'partner', { status }).ok).toBe(true);
    }
  });

  it('gives keys only to the firm’s own apps', () => {
    expect(ask('create', 'partner', { kind: 'builtin' })).toMatchObject({ ok: false, reason: 'not_internal' });
  });

  it('refuses an inactive account first', () => {
    expect(ask('revoke', 'partner', { active: false })).toMatchObject({ ok: false, reason: 'inactive' });
  });
});
