import { describe, expect, it } from 'vitest';
import { checkEndpointInput, decideWebhookChange, liveSecrets, type WebhookGrant } from './rules';

const grant: WebhookGrant = {
  status: 'active',
  grantedScopes: ['tasks:read', 'matters:read'],
  webhookHosts: ['hooks.example.com'],
  eventTypes: ['task.created', 'task.completed', 'invoice.sent'],
};

describe('checkEndpointInput', () => {
  it('accepts a consented host and consented events whose scope is granted', () => {
    expect(checkEndpointInput(grant, { url: 'https://hooks.example.com/in', events: ['task.completed', 'task.created', 'task.created'] }, []))
      .toEqual({ ok: true, url: 'https://hooks.example.com/in', events: ['task.completed', 'task.created'] });
  });

  it('refuses an event the firm did not approve, one whose scope is not granted, and a made-up one', () => {
    const r = checkEndpointInput(grant, { url: 'https://hooks.example.com/in', events: ['matter.created', 'invoice.sent', 'ping', 'nope'] }, []);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.problems.join('\n')).toMatch(/matter\.created was not approved/);
    expect(r.problems.join('\n')).toMatch(/invoice\.sent needs invoices:read/);
    expect(r.problems.join('\n')).toMatch(/ping is not an event/);
    expect(r.problems.join('\n')).toMatch(/nope is not an event/);
  });

  it('refuses a host outside the consent, and the instance’s own', () => {
    expect(checkEndpointInput(grant, { url: 'https://elsewhere.example.org/', events: ['task.created'] }, []).ok).toBe(false);
    expect(checkEndpointInput({ ...grant, webhookHosts: ['lumilex.example.org'] }, { url: 'https://lumilex.example.org/', events: ['task.created'] }, ['lumilex.example.org']).ok).toBe(false);
  });

  it('refuses no events at all', () => {
    expect(checkEndpointInput(grant, { url: 'https://hooks.example.com/', events: [] }, []).ok).toBe(false);
  });
});

describe('decideWebhookChange', () => {
  const base = { firm: { activePartners: 1 }, installation: { kind: 'internal', status: 'active' } };
  const actor = (role: 'partner' | 'admin' | 'lawyer' | 'finance' | 'super_user', active = true) => ({ role, active });

  it('lets a partner, an admin and a super_user manage, and refuses a lawyer and finance in a partnered firm', () => {
    for (const role of ['partner', 'admin', 'super_user'] as const) expect(decideWebhookChange({ ...base, action: 'create', actor: actor(role) }).ok).toBe(true);
    for (const role of ['lawyer', 'finance'] as const) {
      expect(decideWebhookChange({ ...base, action: 'create', actor: actor(role) })).toMatchObject({ ok: false, reason: 'role_cannot_manage_webhooks' });
    }
  });

  it('lets a lawyer manage in a firm with no active partner', () => {
    expect(decideWebhookChange({ ...base, firm: { activePartners: 0 }, action: 'create', actor: actor('lawyer') }).ok).toBe(true);
  });

  it('creates only on an active internal installation, but always lets an endpoint be removed', () => {
    const removed = { ...base, installation: { kind: 'internal', status: 'removed' } };
    expect(decideWebhookChange({ ...removed, action: 'create', actor: actor('partner') })).toMatchObject({ ok: false, reason: 'not_installed' });
    expect(decideWebhookChange({ ...removed, action: 'remove', actor: actor('partner') }).ok).toBe(true);
    expect(decideWebhookChange({ ...base, installation: { kind: 'builtin', status: 'active' }, action: 'list', actor: actor('partner') }))
      .toMatchObject({ ok: false, reason: 'not_internal' });
    expect(decideWebhookChange({ ...base, action: 'list', actor: actor('partner', false) })).toMatchObject({ ok: false, reason: 'inactive' });
  });

  it('shows, changes and removes a connected app’s endpoints, but leaves making them to the app', () => {
    const connected = { ...base, installation: { kind: 'connected', status: 'active' } };
    for (const action of ['list', 'change', 'remove'] as const) {
      expect(decideWebhookChange({ ...connected, action, actor: actor('partner') }).ok).toBe(true);
    }
    expect(decideWebhookChange({ ...connected, action: 'create', actor: actor('partner') }))
      .toMatchObject({ ok: false, reason: 'app_registers_its_own' });
    expect(decideWebhookChange({ ...connected, action: 'list', actor: actor('finance') }))
      .toMatchObject({ ok: false, reason: 'role_cannot_manage_webhooks' });
  });
});

describe('liveSecrets', () => {
  const now = new Date('2026-12-02T00:00:00Z');
  it('signs with the previous secret only until its overlap ends', () => {
    expect(liveSecrets({ current: 'a', previous: 'b', previousUntil: '2026-12-02T01:00:00Z' }, now)).toEqual(['a', 'b']);
    expect(liveSecrets({ current: 'a', previous: 'b', previousUntil: '2026-12-01T23:00:00Z' }, now)).toEqual(['a']);
    expect(liveSecrets({ current: 'a' }, now)).toEqual(['a']);
  });
});
