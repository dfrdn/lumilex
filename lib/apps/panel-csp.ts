/*
 * The Content-Security-Policy of staff pages (docs/rfcs/0001-implementation-spec.md,
 * H3). Pure and import-free: proxy.ts runs on the edge and builds the header
 * from this.
 *
 *   every staff page      frame-ancestors 'self': no other site frames Lumilex
 *                         to steer a click. The Apps pages and the authorize
 *                         page keep their own 'none' (next.config.ts).
 *   a record's page       also frame-src: this instance, the document previews
 *                         the page already shows (blob: and data: PDFs, signed
 *                         Storage links, the Office viewer), and the hosts of
 *                         the panels the firm's active outside apps were
 *                         approved for (framedPanelHosts) — nothing else may
 *                         be framed there.
 *
 * Other pages set no frame-src: the previews they show are not this change's
 * to narrow.
 */

export const STAFF_FRAME_ANCESTORS = "frame-ancestors 'self'";

const RECORD_PAGE = /^\/dashboard\/(?:matters|clients|deliverables|corporations|trademarks|cases)\/[^/]+\/?$/;
const OWN_FRAMING = [/^\/dashboard\/apps(?:\/|$)/, /^\/liaison\/apps(?:\/|$)/, /^\/oauth(?:\/|$)/];
const HOSTNAME = /^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)(\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

/** The previews record pages already frame, besides the app panels. */
const PREVIEW_SOURCES = ["'self'", 'blob:', 'data:', 'https://docs.google.com'];

/** A record's own page: where panels appear. */
export function isRecordPage(pathname: string): boolean {
  return RECORD_PAGE.test(pathname);
}

/** A page whose framing rule is set elsewhere, and stricter. */
export function hasOwnFramingPolicy(pathname: string): boolean {
  return OWN_FRAMING.some((re) => re.test(pathname));
}

export interface FramingInstallation {
  app_id: string;
  /** The hosts pinned at consent: panels' and actions' both. */
  panel_hosts: string[] | null;
  /** The approved manifest's `panels`, as stored. */
  panels: unknown;
}

function panelHostOf(panel: unknown): string | null {
  if (!panel || typeof panel !== 'object') return null;
  const url = (panel as { url?: unknown }).url;
  if (typeof url !== 'string') return null;
  try {
    const u = new URL(url);
    return u.protocol === 'https:' ? u.hostname.toLowerCase() : null;
  } catch {
    return null;
  }
}

/**
 * The hosts a record's page may frame: each installation's panel hosts that
 * were also pinned at consent. An action's host is never framed — an action
 * opens in a new tab — and a blocked app frames nothing.
 */
export function framedPanelHosts(installs: readonly FramingInstallation[], blocked: ReadonlySet<string>): string[] {
  const hosts = installs.flatMap((i) => {
    if (blocked.has(i.app_id) || !Array.isArray(i.panels)) return [];
    const pinned = new Set((i.panel_hosts ?? []).map((h) => h.toLowerCase()));
    return i.panels.map(panelHostOf).filter((h): h is string => !!h && pinned.has(h));
  });
  return [...new Set(hosts)].sort();
}

function originOf(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.origin : null;
  } catch {
    return null;
  }
}

/**
 * The frame-src origins for a record's page. A host that is not a plain DNS
 * name is dropped rather than written into the header, so no stored value can
 * add a directive.
 */
export function panelFrameSources(panelHosts: readonly string[], storageUrl?: string | null): string[] {
  const storage = originOf(storageUrl);
  const panels = [...new Set(panelHosts.map((h) => h.toLowerCase()).filter((h) => HOSTNAME.test(h)))].sort().map((h) => `https://${h}`);
  return [...PREVIEW_SOURCES, ...(storage ? [storage] : []), ...panels];
}

export function recordPageCsp(panelHosts: readonly string[], storageUrl?: string | null): string {
  return `${STAFF_FRAME_ANCESTORS}; frame-src ${panelFrameSources(panelHosts, storageUrl).join(' ')}`;
}
