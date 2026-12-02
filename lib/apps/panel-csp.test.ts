import { describe, expect, it } from 'vitest';
import { framedPanelHosts, hasOwnFramingPolicy, isRecordPage, panelFrameSources, recordPageCsp } from './panel-csp';

describe('the framing policy of staff pages', () => {
  it('knows a record’s own page from its lists and sub-pages', () => {
    expect(isRecordPage('/dashboard/matters/matter-1')).toBe(true);
    expect(isRecordPage('/dashboard/corporations/7f0c')).toBe(true);
    expect(isRecordPage('/dashboard/matters')).toBe(false);
    expect(isRecordPage('/dashboard/trademarks/deadlines/x')).toBe(false);
    expect(isRecordPage('/admin/matters/matter-1')).toBe(false);
  });

  it('leaves the Apps pages and the authorize page to their stricter rule', () => {
    expect(hasOwnFramingPolicy('/dashboard/apps')).toBe(true);
    expect(hasOwnFramingPolicy('/dashboard/apps/connected-apps')).toBe(true);
    expect(hasOwnFramingPolicy('/oauth/authorize')).toBe(true);
    expect(hasOwnFramingPolicy('/dashboard/appsx')).toBe(false);
  });

  it('frames only previews and the approved panel hosts on a record’s page', () => {
    const csp = recordPageCsp(['panels.example.com', 'b.example.com', 'panels.example.com'], 'https://abc.supabase.co');
    expect(csp).toBe("frame-ancestors 'self'; frame-src 'self' blob: data: https://docs.google.com https://abc.supabase.co https://b.example.com https://panels.example.com");
  });

  it('never writes a stored value that is not a host name into the header', () => {
    const sources = panelFrameSources(["evil.example.com; script-src 'unsafe-inline'", 'x.example.com/path', 'ok.example.com']);
    expect(sources.filter((s) => s.startsWith('https://'))).toEqual(['https://docs.google.com', 'https://ok.example.com']);
  });
});

describe('which panel hosts a record’s page frames', () => {
  const panels = (...urls: string[]) => urls.map((url, n) => ({ id: `p${n}`, location: 'matter', title: 'P', url, height: 200 }));

  it('frames a panel’s host only, never a host that serves only actions', () => {
    const hosts = framedPanelHosts([
      { app_id: 'a', panel_hosts: ['notes.example.com', 'panels.notes.example.com'], panels: panels('https://panels.notes.example.com/matter') },
      { app_id: 'b', panel_hosts: ['board.example.com'], panels: panels('https://board.example.com/m', 'https://Board.example.com/c') },
    ], new Set());
    expect(hosts).toEqual(['board.example.com', 'panels.notes.example.com']);
  });

  it('frames nothing for a blocked app, an app with no panels, or a host not pinned at consent', () => {
    expect(framedPanelHosts([
      { app_id: 'blocked', panel_hosts: ['x.example.com'], panels: panels('https://x.example.com/m') },
      { app_id: 'none', panel_hosts: ['y.example.com'], panels: null },
      { app_id: 'unpinned', panel_hosts: ['z.example.com'], panels: panels('https://other.example.com/m') },
      { app_id: 'odd', panel_hosts: ['w.example.com'], panels: [{ url: 'http://w.example.com/m' }, 'https://w.example.com', { url: null }] },
    ], new Set(['blocked']))).toEqual([]);
  });
});
