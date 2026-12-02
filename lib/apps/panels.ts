import { z } from 'zod';
import { scopeCovers, type Scope } from './scopes';

/*
 * Where a connected app shows itself inside Lumilex
 * (docs/rfcs/0001-implementation-spec.md, H3). Pure and client-safe: the
 * manifest schema, the consent screen, the record pages and the panel frame
 * all read it.
 *
 *   panel   a cross-origin, sandboxed frame on a record's page, under fixed
 *           chrome that names the app and its host;
 *   action  an entry under the record's apps menu that opens the app in a new
 *           tab, posting it a context rather than putting one in a URL.
 *
 * Neither gives the app anything by itself. What it learns comes from a
 * five-minute context the instance signs for one record one viewer has
 * already opened, which it trades for a read-only token restricted to that
 * record and acting as that viewer (lib/apps/context-token.ts).
 */

export const PANEL_LOCATIONS = [
  'matter',
  'client',
  'deliverable',
  'subject:corporation',
  'subject:trademark',
  'subject:case',
] as const;
export type PanelLocation = (typeof PANEL_LOCATIONS)[number];

export function isPanelLocation(value: unknown): value is PanelLocation {
  return typeof value === 'string' && (PANEL_LOCATIONS as readonly string[]).includes(value);
}

/** The read scope a placement needs: an app may only sit beside records it may read. */
export const LOCATION_SCOPE: Record<PanelLocation, Scope> = {
  matter: 'matters:read',
  client: 'clients:read',
  deliverable: 'deliverables:read',
  'subject:corporation': 'subjects:read',
  'subject:trademark': 'subjects:read',
  'subject:case': 'subjects:read',
};

/** How the consent screen names a location. */
export const LOCATION_TEXT: Record<PanelLocation, string> = {
  matter: 'each matter',
  client: 'each client',
  deliverable: 'each deliverable',
  'subject:corporation': 'each company',
  'subject:trademark': 'each mark',
  'subject:case': 'each case',
};

export const PANEL_MIN_HEIGHT = 120;
export const PANEL_MAX_HEIGHT = 1200;
export const MAX_PANELS = 10;
export const MAX_ACTIONS = 10;

const KEBAB = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const httpsUrl = z.string().max(2000).regex(/^https:\/\/[^\s]+$/, 'an https:// address');

export const panelSpecSchema = z.object({
  id: z.string().min(1).max(40).regex(KEBAB, 'kebab-case'),
  location: z.enum(PANEL_LOCATIONS),
  title: z.string().trim().min(1).max(40),
  url: httpsUrl,
  height: z.number().int().min(PANEL_MIN_HEIGHT).max(PANEL_MAX_HEIGHT),
}).strict();
export type PanelSpec = z.infer<typeof panelSpecSchema>;

export const actionSpecSchema = z.object({
  id: z.string().min(1).max(40).regex(KEBAB, 'kebab-case'),
  location: z.enum(PANEL_LOCATIONS),
  label: z.string().trim().min(1).max(40),
  url: httpsUrl,
}).strict();
export type ActionSpec = z.infer<typeof actionSpecSchema>;

export interface Placements {
  panels?: readonly PanelSpec[];
  actions?: readonly ActionSpec[];
}

/** `panel:matter`, `action:deliverable`: what the consent document lists, and what a widening adds to. */
export function placementKeys(m: Placements): string[] {
  return [...new Set([
    ...(m.panels ?? []).map((p) => `panel:${p.location}`),
    ...(m.actions ?? []).map((a) => `action:${a.location}`),
  ])].sort();
}

/** A placement key as the consent screen says it. */
export function placementText(key: string): string {
  const [kind, ...rest] = key.split(':');
  const location = rest.join(':');
  const where = isPanelLocation(location) ? LOCATION_TEXT[location] : location;
  return kind === 'panel' ? `A panel on ${where}` : `An action on ${where}`;
}

function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
}

/**
 * The hosts a context is ever handed to: every panel's and every action's.
 * Pinned on the installation at consent (`app_installations.panel_hosts`).
 * Only the panels among them are framed (`framedPanelHosts` in panel-csp.ts).
 */
export function placementHosts(m: Placements): string[] {
  const hosts = [...(m.panels ?? []), ...(m.actions ?? [])].map((p) => hostOf(p.url)).filter((h): h is string => !!h);
  return [...new Set(hosts)].sort();
}

/** `https://panels.example.com`: a placement host as an origin. Only https on 443 is ever accepted. */
export function hostOrigin(host: string): string {
  return `https://${host}`;
}

export interface RecordExtension {
  panels: PanelSpec[];
  actions: ActionSpec[];
}

/**
 * What an installed app shows at one location: the approved manifest's
 * placements there whose read scope the firm still grants and whose host was
 * pinned at consent. A placement the grant no longer covers is simply absent.
 */
export function extensionsAt(
  m: Placements,
  location: PanelLocation,
  grant: { grantedScopes: readonly string[]; panelHosts: readonly string[] },
): RecordExtension {
  const allowed = (p: { location: PanelLocation; url: string }) => {
    const host = hostOf(p.url);
    return p.location === location && !!host && grant.panelHosts.includes(host) && scopeCovers(grant.grantedScopes, LOCATION_SCOPE[location]);
  };
  return { panels: (m.panels ?? []).filter(allowed), actions: (m.actions ?? []).filter(allowed) };
}

// ── The frame's messages ──────────────────────────────────────────

export type PanelMessage =
  | { type: 'ready' }
  | { type: 'resize'; height: number }
  | { type: 'toast'; message: string; tone: 'neutral' | 'success' | 'error' };

export const MAX_TOAST_LENGTH = 200;

export function clampHeight(height: number): number {
  if (!Number.isFinite(height)) return PANEL_MIN_HEIGHT;
  return Math.min(PANEL_MAX_HEIGHT, Math.max(PANEL_MIN_HEIGHT, Math.round(height)));
}

/**
 * Whether a panel may be framed with `allow-same-origin`: an https origin that
 * is not this instance's own. Same-origin content in a frame allowed scripts
 * and same-origin could remove its own sandbox, so the frame refuses to render
 * one, whatever the manifest says.
 */
export function isFramablePanelOrigin(origin: string, instanceOrigin: string): boolean {
  let u: URL;
  try {
    u = new URL(origin);
  } catch {
    return false;
  }
  if (u.protocol !== 'https:' || u.origin !== origin) return false;
  try {
    return new URL(instanceOrigin).origin !== u.origin;
  } catch {
    return false;
  }
}

interface MessageLike {
  source: unknown;
  origin: string;
  data: unknown;
}

/**
 * One message from a panel, or null. Only the frame's own window, from the
 * panel's exact origin, speaking one of the three words: anything else on the
 * page (another frame, an extension, the panel after navigating elsewhere) is
 * ignored.
 */
export function acceptMessage(event: MessageLike, frameWindow: unknown, panelOrigin: string): PanelMessage | null {
  if (!frameWindow || event.source !== frameWindow || event.origin !== panelOrigin) return null;
  const data = event.data;
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  const d = data as Record<string, unknown>;
  switch (d.type) {
    case 'lumilex:ready':
      return { type: 'ready' };
    case 'lumilex:resize':
      return typeof d.height === 'number' && Number.isFinite(d.height) ? { type: 'resize', height: clampHeight(d.height) } : null;
    case 'lumilex:toast': {
      if (typeof d.message !== 'string') return null;
      const message = d.message.replace(/\s+/g, ' ').trim().slice(0, MAX_TOAST_LENGTH);
      if (!message) return null;
      const tone = d.tone === 'success' || d.tone === 'error' ? d.tone : 'neutral';
      return { type: 'toast', message, tone };
    }
    default:
      return null;
  }
}
