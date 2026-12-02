import { describe, expect, it } from 'vitest';
import type { UserRole } from '@/lib/queries/team';
import { decideAppChange, refusalStatus, type AppChange, type AppChangeInput, type InstallationStatus } from './install-rule';

const HASH = 'sha256:current';
const REQUEST_ID = 'req-1';
const ROLES: UserRole[] = ['lawyer', 'partner', 'admin', 'finance', 'super_user', 'chief_liaison_officer', 'liaison_officer'];

function input(over: {
  change: AppChange;
  role?: UserRole;
  solo?: boolean;
  status?: InstallationStatus;
  app?: Partial<AppChangeInput['app']>;
  request?: AppChangeInput['request'] | null;
  hash?: string;
  personId?: string;
  actorKind?: 'person' | 'app';
  active?: boolean;
}): AppChangeInput {
  return {
    change: over.change,
    actor: {
      kind: over.actorKind ?? 'person',
      personId: over.personId ?? 'user-me',
      role: over.role ?? 'partner',
      active: over.active ?? true,
    },
    firm: { activePartners: over.solo ? 0 : 2 },
    app: {
      id: 'drafting', kind: 'builtin', removable: true, entitled: true, blocked: false,
      requiresMissing: [], installedDependents: [], holders: 0, ...over.app,
    },
    installation: { status: over.status ?? 'none' },
    request: over.request === null
      ? undefined
      : over.request ?? { id: REQUEST_ID, status: 'pending', requestedBy: 'user-me' },
    consentHashShown: over.hash ?? HASH,
    consentHashCurrent: HASH,
  };
}

const outcome = (i: AppChangeInput) => {
  const d = decideAppChange(i);
  return d.ok ? `ok:${d.as}` : d.reason;
};

/*
 * The whole matrix: every role, solo or partnered, every change, from the
 * state each change starts in. Each cell is what the decided rule says, written
 * out by hand rather than computed, so a change to the rule has to change a
 * cell here too.
 */
type Cell = Record<UserRole, string>;
const IDENTITY_PARTNERED: Cell = {
  lawyer: 'role_cannot_install', partner: 'ok:partner', admin: 'partner_approval_required',
  finance: 'role_cannot_install', super_user: 'identity_required',
  chief_liaison_officer: 'role_cannot_install', liaison_officer: 'role_cannot_install',
};
const IDENTITY_SOLO: Cell = { ...IDENTITY_PARTNERED, lawyer: 'ok:solo_lawyer' };
const REQUEST: Cell = {
  lawyer: 'role_cannot_install', partner: 'role_cannot_install', admin: 'ok:admin', finance: 'role_cannot_install',
  super_user: 'ok:super_user', chief_liaison_officer: 'role_cannot_install', liaison_officer: 'role_cannot_install',
};
const UNINSTALL_PARTNERED: Cell = {
  lawyer: 'role_cannot_install', partner: 'ok:partner', admin: 'ok:admin', finance: 'role_cannot_install',
  super_user: 'ok:super_user', chief_liaison_officer: 'role_cannot_install', liaison_officer: 'role_cannot_install',
};
const UNINSTALL_SOLO: Cell = { ...UNINSTALL_PARTNERED, lawyer: 'ok:solo_lawyer' };

const MATRIX: { change: AppChange; status: InstallationStatus; partnered: Cell; solo: Cell }[] = [
  { change: { kind: 'install' }, status: 'none', partnered: IDENTITY_PARTNERED, solo: IDENTITY_SOLO },
  { change: { kind: 'approve', requestId: REQUEST_ID }, status: 'none', partnered: IDENTITY_PARTNERED, solo: IDENTITY_SOLO },
  { change: { kind: 'decline', requestId: REQUEST_ID }, status: 'none', partnered: IDENTITY_PARTNERED, solo: IDENTITY_SOLO },
  { change: { kind: 'reconsent' }, status: 'needs_reconsent', partnered: IDENTITY_PARTNERED, solo: IDENTITY_SOLO },
  { change: { kind: 'grant_disclosure', disclosureId: 'x' }, status: 'active', partnered: IDENTITY_PARTNERED, solo: IDENTITY_SOLO },
  { change: { kind: 'request' }, status: 'none', partnered: REQUEST, solo: REQUEST },
  { change: { kind: 'uninstall' }, status: 'active', partnered: UNINSTALL_PARTNERED, solo: UNINSTALL_SOLO },
];

describe('decideAppChange: the matrix', () => {
  for (const row of MATRIX) {
    for (const solo of [false, true]) {
      it(`${row.change.kind} from ${row.status}, ${solo ? 'solo' : 'partnered'} firm`, () => {
        const got = Object.fromEntries(ROLES.map((role) => [role, outcome(input({ change: row.change, role, solo, status: row.status }))]));
        expect(got).toEqual(solo ? row.solo : row.partnered);
      });
    }
  }

  it('lets only the requester withdraw, whatever their role', () => {
    const withdraw: AppChange = { kind: 'withdraw', requestId: REQUEST_ID };
    expect(outcome(input({ change: withdraw, role: 'admin' }))).toBe('ok:admin');
    expect(outcome(input({ change: withdraw, role: 'super_user' }))).toBe('ok:super_user');
    expect(outcome(input({ change: withdraw, role: 'partner', personId: 'user-other' }))).toBe('not_requester');
    expect(outcome(input({ change: withdraw, role: 'admin', personId: 'user-other' }))).toBe('not_requester');
  });
});

describe('decideAppChange: the negative controls', () => {
  it('refuses super_user approving, as an identity decision', () => {
    const d = decideAppChange(input({ change: { kind: 'approve', requestId: REQUEST_ID }, role: 'super_user' }));
    expect(d).toMatchObject({ ok: false, reason: 'identity_required' });
  });

  it('sends an admin installing to a partner', () => {
    const d = decideAppChange(input({ change: { kind: 'install' }, role: 'admin' }));
    expect(d).toMatchObject({ ok: false, reason: 'partner_approval_required' });
    expect(d.ok ? '' : d.message).toMatch(/Ask a partner/);
  });

  it('refuses a lawyer in a firm that has a partner', () => {
    expect(outcome(input({ change: { kind: 'install' }, role: 'lawyer', solo: false }))).toBe('role_cannot_install');
    expect(outcome(input({ change: { kind: 'install' }, role: 'lawyer', solo: true }))).toBe('ok:solo_lawyer');
  });

  it('never uninstalls a system app', () => {
    const d = input({ change: { kind: 'uninstall' }, status: 'active', app: { id: 'settings', kind: 'system', removable: false } });
    expect(outcome(d)).toBe('not_removable');
  });

  it('keeps Liaison while people hold its roles', () => {
    expect(outcome(input({ change: { kind: 'uninstall' }, status: 'active', app: { holders: 2 } }))).toBe('has_holders');
    expect(outcome(input({ change: { kind: 'uninstall' }, status: 'active', app: { installedDependents: ['x'] } }))).toBe('has_dependents');
  });

  it('refuses a stale consent with 409 on every hashed change', () => {
    for (const change of [
      { kind: 'install' }, { kind: 'request' }, { kind: 'approve', requestId: REQUEST_ID }, { kind: 'reconsent' },
      { kind: 'grant_disclosure', disclosureId: 'x' },
    ] as AppChange[]) {
      const role: UserRole = change.kind === 'request' ? 'admin' : 'partner';
      const status: InstallationStatus = change.kind === 'reconsent' ? 'needs_reconsent' : change.kind === 'grant_disclosure' ? 'active' : 'none';
      const d = decideAppChange(input({ change, role, status, hash: 'sha256:old' }));
      expect(d, change.kind).toMatchObject({ ok: false, reason: 'consent_stale' });
      if (!d.ok) expect(refusalStatus(d.reason)).toBe(409);
    }
    // Uninstall, decline and withdraw carry no document.
    expect(outcome(input({ change: { kind: 'uninstall' }, status: 'active', hash: 'sha256:old' }))).toBe('ok:partner');
  });

  it('still uninstalls a blocked app, and refuses everything that widens it', () => {
    const blocked = { blocked: true };
    expect(outcome(input({ change: { kind: 'uninstall' }, status: 'active', app: blocked }))).toBe('ok:partner');
    expect(outcome(input({ change: { kind: 'install' }, app: blocked }))).toBe('blocked_by_operator');
    expect(outcome(input({ change: { kind: 'request' }, role: 'admin', app: blocked }))).toBe('blocked_by_operator');
    expect(outcome(input({ change: { kind: 'approve', requestId: REQUEST_ID }, app: blocked }))).toBe('blocked_by_operator');
    expect(outcome(input({ change: { kind: 'decline', requestId: REQUEST_ID }, app: blocked }))).toBe('ok:partner');
  });

  it('never lets an app install an app, even as a partner', () => {
    expect(outcome(input({ change: { kind: 'install' }, actorKind: 'app' }))).toBe('app_actor');
    expect(outcome(input({ change: { kind: 'uninstall' }, status: 'active', actorKind: 'app' }))).toBe('app_actor');
  });

  it('refuses an inactive person', () => {
    expect(outcome(input({ change: { kind: 'install' }, active: false }))).toBe('inactive');
  });
});

describe('decideAppChange: state and order', () => {
  it('refuses installing what is installed, and removing what is not', () => {
    expect(outcome(input({ change: { kind: 'install' }, status: 'active' }))).toBe('already_installed');
    expect(outcome(input({ change: { kind: 'request' }, role: 'admin', status: 'needs_reconsent' }))).toBe('already_installed');
    expect(outcome(input({ change: { kind: 'uninstall' }, status: 'none' }))).toBe('not_installed');
    expect(outcome(input({ change: { kind: 'uninstall' }, status: 'removed' }))).toBe('not_installed');
    expect(outcome(input({ change: { kind: 'install' }, status: 'removed' }))).toBe('ok:partner');
  });

  it('re-consents only an installation that needs it', () => {
    expect(outcome(input({ change: { kind: 'reconsent' }, status: 'active' }))).toBe('already_installed');
    expect(outcome(input({ change: { kind: 'reconsent' }, status: 'none' }))).toBe('not_installed');
  });

  it('grants a disclosure only on an installed app', () => {
    expect(outcome(input({ change: { kind: 'grant_disclosure', disclosureId: 'x' }, status: 'none' }))).toBe('not_installed');
  });

  it('decides a request only while it is pending, and only that request', () => {
    const decided = { id: REQUEST_ID, status: 'approved', requestedBy: 'user-me' };
    expect(outcome(input({ change: { kind: 'approve', requestId: REQUEST_ID }, request: decided }))).toBe('request_not_pending');
    expect(outcome(input({ change: { kind: 'decline', requestId: REQUEST_ID }, request: null }))).toBe('request_not_pending');
    expect(outcome(input({ change: { kind: 'approve', requestId: 'req-other' } }))).toBe('request_not_pending');
  });

  it('checks the actor, then the block, then the entitlement, then the role', () => {
    // An app actor on a blocked, unentitled app is refused as an app first.
    const all = { blocked: true, entitled: false };
    expect(outcome(input({ change: { kind: 'install' }, actorKind: 'app', app: all }))).toBe('app_actor');
    expect(outcome(input({ change: { kind: 'install' }, app: all }))).toBe('blocked_by_operator');
    expect(outcome(input({ change: { kind: 'install' }, role: 'super_user', app: { entitled: false } }))).toBe('not_entitled');
    expect(outcome(input({ change: { kind: 'install' }, app: { requiresMissing: ['library'] } }))).toBe('requires_missing');
    // A refused role does not learn that the hash was stale.
    expect(outcome(input({ change: { kind: 'install' }, role: 'admin', hash: 'sha256:old' }))).toBe('partner_approval_required');
  });
});

describe('a firm’s own app (internal)', () => {
  const internal = { id: 'internal.x', kind: 'internal' as const };

  it('is re-consented whenever it widens, while it is active', () => {
    expect(outcome(input({ change: { kind: 'reconsent' }, status: 'active', app: internal }))).toBe('ok:partner');
    expect(outcome(input({ change: { kind: 'reconsent' }, status: 'active', app: internal, role: 'admin' }))).toBe('partner_approval_required');
    expect(outcome(input({ change: { kind: 'reconsent' }, status: 'active', app: internal, hash: 'sha256:stale' }))).toBe('consent_stale');
  });

  it('a built-in is re-consented only when Lumilex changed what it sends out', () => {
    expect(outcome(input({ change: { kind: 'reconsent' }, status: 'active' }))).toBe('already_installed');
  });

  it('narrows like an uninstall: a role check, with no consent, even when blocked', () => {
    const cell: Cell = {
      lawyer: 'role_cannot_install', partner: 'ok:partner', admin: 'ok:admin', finance: 'role_cannot_install',
      super_user: 'ok:super_user', chief_liaison_officer: 'role_cannot_install', liaison_officer: 'role_cannot_install',
    };
    for (const role of ROLES) {
      expect(outcome(input({ change: { kind: 'narrow' }, role, status: 'active', app: { ...internal, blocked: true }, hash: 'x' })), role)
        .toBe(cell[role]);
    }
    expect(outcome(input({ change: { kind: 'narrow' }, role: 'lawyer', solo: true, status: 'active', app: internal }))).toBe('ok:solo_lawyer');
  });

  it('narrows only what is installed, and never a built-in', () => {
    expect(outcome(input({ change: { kind: 'narrow' }, status: 'none', app: internal }))).toBe('not_installed');
    expect(outcome(input({ change: { kind: 'narrow' }, status: 'active' }))).toBe('not_removable');
  });

  it('cannot be installed before the Developer API', () => {
    expect(outcome(input({ change: { kind: 'install' }, app: { ...internal, requiresMissing: ['developer-api'] } }))).toBe('requires_missing');
  });
});

describe('a suspended installation', () => {
  const connected = { id: 'com.example.notifier', kind: 'connected' as const };

  it('only leaves: no re-consent, disclosure grant or narrowing, whoever asks', () => {
    for (const role of ROLES) {
      for (const change of [{ kind: 'reconsent' }, { kind: 'narrow' }, { kind: 'grant_disclosure', disclosureId: 'd' }] as AppChange[]) {
        expect(outcome(input({ change, role, status: 'suspended', app: connected })), `${role} ${change.kind}`).toBe('suspended');
      }
    }
  });

  it('control: the same changes on an active installation are decided as usual', () => {
    expect(outcome(input({ change: { kind: 'reconsent' }, status: 'active', app: connected }))).toBe('ok:partner');
    expect(outcome(input({ change: { kind: 'narrow' }, status: 'active', app: connected }))).toBe('ok:partner');
    expect(outcome(input({ change: { kind: 'grant_disclosure', disclosureId: 'd' }, status: 'active', app: connected }))).toBe('ok:partner');
  });

  it('can still be removed', () => {
    expect(outcome(input({ change: { kind: 'uninstall' }, status: 'suspended', app: connected }))).toBe('ok:partner');
    expect(outcome(input({ change: { kind: 'uninstall' }, role: 'admin', status: 'suspended', app: connected }))).toBe('ok:admin');
  });

  it('is refused with 403', () => {
    expect(refusalStatus('suspended')).toBe(403);
  });
});
