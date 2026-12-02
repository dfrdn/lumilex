import { describe, expect, it } from 'vitest';
import {
  PANEL_MAX_HEIGHT, PANEL_MIN_HEIGHT, acceptMessage, clampHeight, extensionsAt, isFramablePanelOrigin, placementHosts,
  placementKeys, placementText, type PanelSpec,
} from './panels';

const ORIGIN = 'https://panels.example.com';
const frame = { name: 'the panel' };
const other = { name: 'another window' };
const msg = (data: unknown, over: Partial<{ source: unknown; origin: string }> = {}) => ({ source: frame, origin: ORIGIN, data, ...over });

describe('a panel’s messages', () => {
  it('takes ready, resize and toast from the frame’s own window at its exact origin', () => {
    expect(acceptMessage(msg({ type: 'lumilex:ready' }), frame, ORIGIN)).toEqual({ type: 'ready' });
    expect(acceptMessage(msg({ type: 'lumilex:resize', height: 400 }), frame, ORIGIN)).toEqual({ type: 'resize', height: 400 });
    expect(acceptMessage(msg({ type: 'lumilex:toast', message: 'Saved', tone: 'success' }), frame, ORIGIN))
      .toEqual({ type: 'toast', message: 'Saved', tone: 'success' });
  });

  it('ignores another window, another origin, a lookalike origin and no frame at all', () => {
    expect(acceptMessage(msg({ type: 'lumilex:ready' }, { source: other }), frame, ORIGIN)).toBeNull();
    expect(acceptMessage(msg({ type: 'lumilex:ready' }, { origin: 'https://evil.example.com' }), frame, ORIGIN)).toBeNull();
    expect(acceptMessage(msg({ type: 'lumilex:ready' }, { origin: 'https://panels.example.com.evil.com' }), frame, ORIGIN)).toBeNull();
    expect(acceptMessage(msg({ type: 'lumilex:ready' }), null, ORIGIN)).toBeNull();
  });

  it('ignores anything that is not one of the three words, and never navigates', () => {
    for (const data of [null, 'lumilex:ready', [], { type: 'lumilex:navigate', url: 'https://evil.example.com' }, { type: 'lumilex:context', token: 'x' }]) {
      expect(acceptMessage(msg(data), frame, ORIGIN)).toBeNull();
    }
    expect(acceptMessage(msg({ type: 'lumilex:resize', height: 'tall' }), frame, ORIGIN)).toBeNull();
    expect(acceptMessage(msg({ type: 'lumilex:toast', message: '   ' }), frame, ORIGIN)).toBeNull();
  });

  it('clamps a resize and shortens a toast', () => {
    expect(clampHeight(10)).toBe(PANEL_MIN_HEIGHT);
    expect(clampHeight(99_999)).toBe(PANEL_MAX_HEIGHT);
    expect(clampHeight(Number.NaN)).toBe(PANEL_MIN_HEIGHT);
    const long = acceptMessage(msg({ type: 'lumilex:toast', message: 'x'.repeat(500), tone: 'loud' }), frame, ORIGIN);
    expect(long).toEqual({ type: 'toast', message: 'x'.repeat(200), tone: 'neutral' });
  });
});

describe('which origins a panel may be framed from', () => {
  it('only https, and never this instance’s own origin', () => {
    expect(isFramablePanelOrigin(ORIGIN, 'https://lumilex.example.com')).toBe(true);
    expect(isFramablePanelOrigin('https://lumilex.example.com', 'https://lumilex.example.com')).toBe(false);
    expect(isFramablePanelOrigin('http://panels.example.com', 'https://lumilex.example.com')).toBe(false);
    expect(isFramablePanelOrigin('https://panels.example.com/path', 'https://lumilex.example.com')).toBe(false);
    expect(isFramablePanelOrigin('javascript:alert(1)', 'https://lumilex.example.com')).toBe(false);
  });
});

describe('what an installed app shows at a location', () => {
  const panel = (over: Partial<PanelSpec> = {}): PanelSpec => ({ id: 'p', location: 'matter', title: 'P', url: `${ORIGIN}/m`, height: 300, ...over });
  const m = {
    panels: [panel(), panel({ id: 'c', location: 'client', url: `${ORIGIN}/c` })],
    actions: [{ id: 'a', location: 'matter' as const, label: 'A', url: 'https://example.com/a' }],
  };

  it('keeps placements at the location whose scope is granted and whose host was pinned', () => {
    const at = extensionsAt(m, 'matter', { grantedScopes: ['matters:read'], panelHosts: ['panels.example.com', 'example.com'] });
    expect(at.panels.map((p) => p.id)).toEqual(['p']);
    expect(at.actions.map((a) => a.id)).toEqual(['a']);
  });

  it('drops a placement whose scope the grant no longer covers, or whose host was never approved', () => {
    expect(extensionsAt(m, 'matter', { grantedScopes: ['clients:read'], panelHosts: ['panels.example.com', 'example.com'] }).panels).toEqual([]);
    expect(extensionsAt(m, 'matter', { grantedScopes: ['matters:read'], panelHosts: ['panels.example.com'] }).actions).toEqual([]);
  });

  it('names placements and their hosts for the consent document', () => {
    expect(placementKeys(m)).toEqual(['action:matter', 'panel:client', 'panel:matter']);
    expect(placementHosts(m)).toEqual(['example.com', 'panels.example.com']);
    expect(placementText('panel:subject:trademark')).toBe('A panel on each mark');
    expect(placementText('action:deliverable')).toBe('An action on each deliverable');
  });
});
