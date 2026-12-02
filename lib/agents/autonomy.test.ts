import { describe, expect, it } from 'vitest';
import {
  appAgentId, effectiveAutonomy, isAgentKey, lowerAutonomy, maySwitchAgents, parseAppAgentId,
  mayProposeKind,
} from './autonomy';

describe('effectiveAutonomy', () => {
  it('is the platform tier for a built-in agent', () => {
    expect(effectiveAutonomy({ platform: 'propose' })).toBe('propose');
    expect(effectiveAutonomy({ platform: 'read_only' })).toBe('read_only');
  });

  it('is disabled for an agent nobody registered', () => {
    expect(effectiveAutonomy({ platform: null })).toBe('disabled');
    expect(effectiveAutonomy({ platform: null, installation: { autonomy: 'propose', active: true } })).toBe('disabled');
  });

  it('is the lower of the platform and the firm', () => {
    expect(effectiveAutonomy({ platform: 'propose', installation: { autonomy: 'propose', active: true } })).toBe('propose');
    expect(effectiveAutonomy({ platform: 'propose', installation: { autonomy: 'read_only', active: true } })).toBe('read_only');
    expect(effectiveAutonomy({ platform: 'read_only', installation: { autonomy: 'propose', active: true } })).toBe('read_only');
    expect(effectiveAutonomy({ platform: 'disabled', installation: { autonomy: 'propose', active: true } })).toBe('disabled');
    expect(effectiveAutonomy({ platform: 'propose', installation: { autonomy: 'disabled', active: true } })).toBe('disabled');
  });

  it('is disabled when the firm has no row, or the installation is not active', () => {
    expect(effectiveAutonomy({ platform: 'propose', installation: { autonomy: null, active: true } })).toBe('disabled');
    expect(effectiveAutonomy({ platform: 'propose', installation: { autonomy: 'propose', active: false } })).toBe('disabled');
  });

  it('refuses a tier the schema does not have', () => {
    expect(effectiveAutonomy({ platform: 'auto' as never })).toBe('disabled');
    expect(effectiveAutonomy({ platform: 'propose', installation: { autonomy: 'auto' as never, active: true } })).toBe('disabled');
  });

  it('never rises above either answer', () => {
    const tiers = ['disabled', 'read_only', 'propose'] as const;
    for (const a of tiers) for (const b of tiers) expect(lowerAutonomy(a, b)).toBe(tiers[Math.min(tiers.indexOf(a), tiers.indexOf(b))]);
  });
});

describe('app agent ids', () => {
  it('round-trips', () => {
    const id = appAgentId('com.example.docket.watcher', 'deadline-finder');
    expect(id).toBe('app:com.example.docket.watcher:deadline-finder');
    expect(parseAppAgentId(id)).toEqual({ appId: 'com.example.docket.watcher', agentKey: 'deadline-finder' });
  });

  it('is not a built-in agent id, nor anything malformed', () => {
    expect(parseAppAgentId('lumilex-assistant')).toBeNull();
    expect(parseAppAgentId('app:')).toBeNull();
    expect(parseAppAgentId('app:com.example.x:')).toBeNull();
    expect(parseAppAgentId('app:com.example.x:Bad_Key')).toBeNull();
    expect(parseAppAgentId('app::key')).toBeNull();
  });

  it('keys are short kebab-case', () => {
    expect(isAgentKey('triage')).toBe(true);
    expect(isAgentKey('a'.repeat(41))).toBe(false);
    expect(isAgentKey('Triage')).toBe(false);
  });
});

describe('maySwitchAgents', () => {
  it('lets a partner, an admin and a super_user switch, in any firm', () => {
    for (const role of ['partner', 'admin', 'super_user']) {
      expect(maySwitchAgents(role, 2)).toBe(true);
      expect(maySwitchAgents(role, 0)).toBe(true);
    }
  });

  it('lets a lawyer switch only in a firm with no active partner', () => {
    expect(maySwitchAgents('lawyer', 0)).toBe(true);
    expect(maySwitchAgents('lawyer', 1)).toBe(false);
  });

  it('never lets finance or a liaison officer switch', () => {
    expect(maySwitchAgents('finance', 0)).toBe(false);
    expect(maySwitchAgents('liaison_officer', 0)).toBe(false);
    expect(maySwitchAgents(undefined, 0)).toBe(false);
  });
});

describe('mayProposeKind', () => {
  it('lets an app’s agent file only the kinds its approved manifest declares', () => {
    const agent = { id: 'app:com.example.docket:quiet', proposes: ['task'] };
    expect(mayProposeKind(agent, 'task')).toBe(true);
    expect(mayProposeKind(agent, 'deadline_chain')).toBe(false);
  });

  it('refuses every kind to an app’s agent whose kinds were never recorded', () => {
    expect(mayProposeKind({ id: 'app:com.example.docket:quiet' }, 'task')).toBe(false);
    expect(mayProposeKind({ id: 'app:com.example.docket:quiet', proposes: [] }, 'task')).toBe(false);
  });

  it('leaves a built-in agent’s kinds to its code', () => {
    expect(mayProposeKind({ id: 'lumilex-assistant' }, 'deadline_chain')).toBe(true);
  });
});
