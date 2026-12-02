import { z } from 'zod';
import { Plug } from 'lucide-react';
import type { AppManifest, Disclosure } from './manifest';
import type { ConsentDocument } from './consent';
import { SCOPE_TEXT, scopeCovers, scopeUses, validateScopes, type Scope } from './scopes';
import { checkOutboundUrl } from './outbound-url';
import { EVENT_TYPES, isEventType } from '@/lib/events/catalog';
import { SERVICE_ROLES } from './internal';
import { SUGGESTION_KINDS } from '@/lib/agents/payloads';
import {
  LOCATION_SCOPE, MAX_ACTIONS, MAX_PANELS, actionSpecSchema, panelSpecSchema, placementHosts, placementKeys, placementText,
} from './panels';

/*
 * What an app from outside the firm says about itself
 * (docs/rfcs/0001-implementation-spec.md, G3), and how that becomes a consent
 * document and a registry entry. Pure and client-safe: the in-product
 * validator, the authorize page, the refresh cron and the tests all parse
 * through `parseConnectedManifest`, and public/schemas/app-manifest.v1.json is
 * generated from the same schema.
 *
 * The rules a JSON schema cannot hold are the ones that matter most, and they
 * are checked here against the URL the manifest was fetched from:
 *
 *   - the app id is the manifest host reversed, then one name: an app on
 *     notifier.example.com is `com.example.notifier.<name>`, so an id can't
 *     claim another publisher's host, and no public-suffix list is needed;
 *   - every redirect URI and webhook host is the manifest host or under it,
 *     and none is this instance's own address or a firm's;
 *   - the events it subscribes to are ones its scopes can read;
 *   - an app that reads anything says where what it reads goes;
 *   - the icon is a PNG, by its header, square, 64–256 px, embedded (never a
 *     URL a viewer's browser would fetch from the publisher);
 *   - an app that declares agents (RFC 0001, I) may only read, file
 *     suggestions (`proposals:write`, which only it may hold) and manage its
 *     webhooks, and files as its own account: never `tasks:write` or any
 *     other write, so its agents can do nothing but ask a person.
 */

export const CONNECTED_MANIFEST_VERSION = 1;
export const MAX_MANIFEST_BYTES = 64 * 1024;
export const MAX_ICON_BYTES = 48 * 1024;
export const ICON_MIN_PX = 64;
export const ICON_MAX_PX = 256;

/** The day a connected app's disclosures take their form: part of what is hashed, the same for every app. */
export const CONNECTED_DISCLOSURE_SINCE = '2026-12-04';

export const PRINCIPAL_MODES = ['service', 'delegate', 'both'] as const;
export type PrincipalMode = (typeof PRINCIPAL_MODES)[number];

const HOSTNAME = /^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)(\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;
const KEBAB = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
const BASE64URL_32 = /^[A-Za-z0-9_-]{43}$/;
export const CONNECTED_APP_ID = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/;
/** Ids this repository keeps for itself. */
export const RESERVED_ID_PREFIXES = ['co.lumilex.', 'internal.'];

/** An app may declare a few agents, each suggesting some of these kinds. */
export const MAX_AGENTS = 5;

export const agentSpecSchema = z.object({
  key: z.string().max(40).regex(KEBAB, 'kebab-case'),
  name: z.string().trim().min(1).max(60),
  description: z.string().trim().min(1).max(300),
  proposes: z.array(z.enum(SUGGESTION_KINDS)).min(1).max(SUGGESTION_KINDS.length),
}).strict();
export type AgentSpec = z.infer<typeof agentSpecSchema>;

const httpsUrl = z.string().max(2000).regex(/^https:\/\/[^\s]+$/, 'an https:// address');

/** An Ed25519 public key. A private key (`d`) is refused by `.strict()`: it must never leave the publisher. */
export const ed25519JwkSchema = z.object({
  kty: z.literal('OKP'),
  crv: z.literal('Ed25519'),
  x: z.string().regex(BASE64URL_32, '32 bytes, base64url'),
  kid: z.string().min(1).max(64),
  use: z.literal('sig').optional(),
  alg: z.literal('EdDSA').optional(),
}).strict();
export type Ed25519Jwk = z.infer<typeof ed25519JwkSchema>;

export const jwksSchema = z.object({ keys: z.array(ed25519JwkSchema).min(1).max(3) }).strict();
export type Jwks = z.infer<typeof jwksSchema>;

const disclosureSchema = z.object({
  id: z.string().min(1).max(60).regex(KEBAB, 'kebab-case'),
  to: z.string().min(1).max(120),
  what: z.string().min(1).max(500),
  purpose: z.string().min(1).max(300),
  retention: z.string().min(1).max(200),
  location: z.string().min(1).max(120),
}).strict();

export const connectedManifestSchema = z.object({
  manifestVersion: z.literal(CONNECTED_MANIFEST_VERSION),
  id: z.string().max(120).regex(CONNECTED_APP_ID, 'reversed host, then a name: com.example.notifier.hearing-notifier'),
  version: z.string().max(40).regex(SEMVER, 'a semantic version such as 1.2.0'),
  name: z.string().trim().min(1).max(60),
  publisher: z.object({
    name: z.string().trim().min(1).max(80),
    url: httpsUrl,
    email: z.string().max(200).email(),
  }).strict(),
  description: z.string().trim().min(1).max(500),
  homepage: httpsUrl,
  privacyPolicy: httpsUrl,
  support: httpsUrl,
  icon: z.object({ png_base64: z.string().min(1).max(Math.ceil(MAX_ICON_BYTES / 3) * 4 + 4) }).strict(),
  redirectUris: z.array(httpsUrl).min(1).max(5),
  jwks: jwksSchema,
  principal: z.enum(PRINCIPAL_MODES),
  serviceRole: z.enum(SERVICE_ROLES).optional(),
  scopes: z.array(z.object({ scope: z.string().max(40), why: z.string().trim().min(1).max(200) }).strict()).min(1).max(30),
  disclosures: z.array(disclosureSchema).max(10),
  webhookHosts: z.array(z.string().max(253)).max(5).optional(),
  events: z.array(z.string().max(60)).max(30).optional(),
  panels: z.array(panelSpecSchema).max(MAX_PANELS).optional(),
  actions: z.array(actionSpecSchema).max(MAX_ACTIONS).optional(),
  agents: z.array(agentSpecSchema).max(MAX_AGENTS).optional(),
}).strict();

export type ConnectedManifest = z.infer<typeof connectedManifestSchema>;

export interface ManifestProblem {
  /** A JSON pointer into the manifest: `/redirectUris/1`. Empty for the document as a whole. */
  pointer: string;
  detail: string;
}

export type ManifestCheck =
  | { ok: true; manifest: ConnectedManifest; host: string }
  | { ok: false; problems: ManifestProblem[] };

/** `notifier.example.com` → `com.example.notifier`. */
export function reverseHost(host: string): string {
  return host.toLowerCase().split('.').reverse().join('.');
}

/** The host a manifest URL names, or null when it is not an https URL on a DNS name. */
export function manifestHost(manifestUrl: string): string | null {
  let u: URL;
  try {
    u = new URL(manifestUrl);
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' || u.username || u.password || u.port !== '') return null;
  const host = u.hostname.toLowerCase();
  return HOSTNAME.test(host) && !/^\d+(\.\d+){3}$/.test(host) ? host : null;
}

/** Whether `id` is `reverse(host)` and then exactly one more name. */
export function appIdMatchesHost(id: string, host: string): boolean {
  const prefix = `${reverseHost(host)}.`;
  if (!id.startsWith(prefix)) return false;
  return KEBAB.test(id.slice(prefix.length));
}

export function isConnectedAppId(id: string): boolean {
  return CONNECTED_APP_ID.test(id) && !RESERVED_ID_PREFIXES.some((p) => id.startsWith(p));
}

function underHost(host: string, base: string): boolean {
  return host === base || host.endsWith(`.${base}`);
}

/** The width and height of a PNG, read from its header, or null when it is not one. */
export function pngSize(bytes: Uint8Array): { width: number; height: number } | null {
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (bytes.length < 33 || signature.some((b, i) => bytes[i] !== b)) return null;
  // The first chunk must be IHDR, 13 bytes long.
  const len = (bytes[8] << 24) | (bytes[9] << 16) | (bytes[10] << 8) | bytes[11];
  const type = String.fromCharCode(bytes[12], bytes[13], bytes[14], bytes[15]);
  if (len !== 13 || type !== 'IHDR') return null;
  const read = (o: number) => ((bytes[o] << 24) | (bytes[o + 1] << 16) | (bytes[o + 2] << 8) | bytes[o + 3]) >>> 0;
  return { width: read(16), height: read(20) };
}

function decodeBase64(text: string): Uint8Array | null {
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(text) || text.length % 4 !== 0) return null;
  if (typeof atob === 'function') {
    const bin = atob(text);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  return null;
}

function zodProblems(error: z.ZodError): ManifestProblem[] {
  return error.issues.map((i) => ({
    pointer: i.path.length ? `/${i.path.map(String).join('/')}` : '',
    detail: i.message,
  }));
}

export interface ManifestContext {
  /** The https URL the manifest was fetched from. */
  manifestUrl: string;
  /** The platform's own hostname and every firm_domains host: no app redirects or sends there. */
  instanceHosts?: readonly string[];
}

/** Validate a manifest against its schema and the URL it came from. Never throws. */
export function parseConnectedManifest(input: unknown, ctx: ManifestContext): ManifestCheck {
  const host = manifestHost(ctx.manifestUrl);
  if (!host) return { ok: false, problems: [{ pointer: '', detail: 'The manifest must be served over https:// from a host name, on the standard port.' }] };

  const parsed = connectedManifestSchema.safeParse(input);
  if (!parsed.success) return { ok: false, problems: zodProblems(parsed.error) };
  const m = parsed.data;
  const problems: ManifestProblem[] = [];
  const instance = (ctx.instanceHosts ?? []).map((h) => h.toLowerCase().split(':')[0]);

  if (!isConnectedAppId(m.id)) problems.push({ pointer: '/id', detail: 'This id is reserved.' });
  else if (!appIdMatchesHost(m.id, host)) {
    problems.push({ pointer: '/id', detail: `The id must be ${reverseHost(host)}. and then one name, because the manifest is on ${host}.` });
  }
  if (instance.includes(host)) problems.push({ pointer: '', detail: 'A manifest cannot be served from this Lumilex’s own address or a firm’s.' });

  const seenRedirects = new Set<string>();
  m.redirectUris.forEach((uri, i) => {
    const pointer = `/redirectUris/${i}`;
    if (uri.includes('#')) problems.push({ pointer, detail: 'No fragment (#…) in a redirect URI.' });
    if (uri.includes('*')) problems.push({ pointer, detail: 'No wildcard in a redirect URI: list each address exactly.' });
    const checked = checkOutboundUrl(uri, [host], { instanceHosts: instance });
    if (!checked.ok) problems.push({ pointer, detail: checked.problem });
    else if (checked.url !== uri) problems.push({ pointer, detail: `Write it exactly as it will be sent: ${checked.url}` });
    if (seenRedirects.has(uri)) problems.push({ pointer, detail: 'Listed twice.' });
    seenRedirects.add(uri);
  });

  (m.webhookHosts ?? []).forEach((h, i) => {
    const pointer = `/webhookHosts/${i}`;
    const lower = h.toLowerCase();
    if (lower !== h || !HOSTNAME.test(h)) problems.push({ pointer, detail: 'A lowercase host name such as hooks.example.com.' });
    else if (!underHost(h, host)) problems.push({ pointer, detail: `Must be ${host} or a host under it.` });
    else if (instance.includes(h)) problems.push({ pointer, detail: 'Not this Lumilex’s own address, or a firm’s.' });
  });

  const kids = new Set<string>();
  m.jwks.keys.forEach((k, i) => {
    if (kids.has(k.kid)) problems.push({ pointer: `/jwks/keys/${i}/kid`, detail: 'Each key needs its own kid.' });
    kids.add(k.kid);
  });

  const requested = m.scopes.map((s) => s.scope);
  if (new Set(requested).size !== requested.length) problems.push({ pointer: '/scopes', detail: 'A scope is listed twice.' });
  const agents = m.agents ?? [];
  const scopes = validateScopes(requested, { agents: agents.length > 0 });
  if (!scopes.ok) {
    for (const p of scopes.problems) {
      const at = requested.findIndex((s) => p.startsWith(`${s}:`));
      problems.push({ pointer: at >= 0 ? `/scopes/${at}/scope` : '/scopes', detail: p });
    }
  } else if (scopes.scopes.includes('proposals:write') && agents.length === 0) {
    problems.push({ pointer: '/scopes', detail: 'proposals:write: only an app that declares agents files suggestions.' });
  }
  if (agents.length > 0) {
    if (!requested.includes('proposals:write')) {
      problems.push({ pointer: '/agents', detail: 'An app with agents asks for proposals:write: it is how their suggestions reach a person.' });
    }
    if (m.principal === 'delegate') {
      problems.push({ pointer: '/agents', detail: 'Agents file suggestions as the app’s own account: use "service" or "both".' });
    }
    const keys = new Set<string>();
    agents.forEach((a, i) => {
      if (keys.has(a.key)) problems.push({ pointer: `/agents/${i}/key`, detail: 'Each agent needs its own key.' });
      keys.add(a.key);
      if (new Set(a.proposes).size !== a.proposes.length) problems.push({ pointer: `/agents/${i}/proposes`, detail: 'A kind is listed twice.' });
    });
  }

  (m.events ?? []).forEach((e, i) => {
    const pointer = `/events/${i}`;
    if (!isEventType(e)) problems.push({ pointer, detail: `${e} is not an event.` });
    else if (!scopeCovers(requested, EVENT_TYPES[e])) problems.push({ pointer, detail: `${e} needs ${EVENT_TYPES[e]}.` });
  });
  if ((m.events ?? []).length > 0 && !requested.includes('webhooks:manage')) {
    problems.push({ pointer: '/events', detail: 'An app that receives events needs webhooks:manage to register where.' });
  }
  if (m.principal === 'delegate' && (requested.includes('webhooks:manage') || (m.events ?? []).length > 0)) {
    problems.push({
      pointer: '/events',
      detail: 'Events are checked against the app’s own account before they are sent, so an app that acts only as each person receives none: use "both".',
    });
  }
  if ((m.events ?? []).length > 0 && (m.webhookHosts ?? []).length === 0) {
    problems.push({ pointer: '/webhookHosts', detail: 'Name the hosts events are sent to.' });
  }

  const placements = [
    ...(m.panels ?? []).map((p, i) => ({ p, pointer: `/panels/${i}`, kind: 'panels' })),
    ...(m.actions ?? []).map((p, i) => ({ p, pointer: `/actions/${i}`, kind: 'actions' })),
  ];
  const placementIds = new Set<string>();
  for (const { p, pointer, kind } of placements) {
    const key = `${kind}:${p.id}`;
    if (placementIds.has(key)) problems.push({ pointer: `${pointer}/id`, detail: 'Each needs its own id.' });
    placementIds.add(key);
    if (p.url.includes('#')) problems.push({ pointer: `${pointer}/url`, detail: 'No fragment (#…) in the address.' });
    const checked = checkOutboundUrl(p.url, [host], { instanceHosts: instance });
    if (!checked.ok) problems.push({ pointer: `${pointer}/url`, detail: checked.problem });
    else if (checked.url !== p.url) problems.push({ pointer: `${pointer}/url`, detail: `Write it exactly as it will be used: ${checked.url}` });
    const needs = LOCATION_SCOPE[p.location];
    if (!scopeCovers(requested, needs)) {
      problems.push({ pointer: `${pointer}/location`, detail: `Showing on ${p.location} needs ${needs}.` });
    }
  }

  const reads = requested.some((s) => s.endsWith(':read') || s === 'files:content');
  if (reads && m.disclosures.length === 0) {
    problems.push({ pointer: '/disclosures', detail: 'An app that reads the firm’s records says where what it reads goes: at least one disclosure.' });
  }
  const ids = new Set<string>();
  m.disclosures.forEach((d, i) => {
    if (ids.has(d.id)) problems.push({ pointer: `/disclosures/${i}/id`, detail: 'Each disclosure needs its own id.' });
    ids.add(d.id);
  });

  if (m.principal !== 'delegate' && !m.serviceRole) {
    problems.push({ pointer: '/serviceRole', detail: 'An app that acts as its own account names its access level: lawyer, finance or admin.' });
  }
  if (m.principal === 'delegate' && m.serviceRole) {
    problems.push({ pointer: '/serviceRole', detail: 'An app that acts only as each person who connects it has no access level of its own.' });
  }

  const icon = decodeBase64(m.icon.png_base64);
  if (!icon) problems.push({ pointer: '/icon/png_base64', detail: 'Not base64.' });
  else if (icon.length > MAX_ICON_BYTES) problems.push({ pointer: '/icon/png_base64', detail: `At most ${MAX_ICON_BYTES / 1024} KB.` });
  else {
    const size = pngSize(icon);
    if (!size) problems.push({ pointer: '/icon/png_base64', detail: 'Not a PNG.' });
    else if (size.width !== size.height || size.width < ICON_MIN_PX || size.width > ICON_MAX_PX) {
      problems.push({ pointer: '/icon/png_base64', detail: `A square PNG of ${ICON_MIN_PX} to ${ICON_MAX_PX} pixels; this is ${size.width}×${size.height}.` });
    }
  }

  if (problems.length > 0) return { ok: false, problems };
  return { ok: true, manifest: m, host };
}

/** The scopes a parsed manifest asks for, sorted. */
export function manifestScopeList(m: ConnectedManifest): Scope[] {
  return [...new Set(m.scopes.map((s) => s.scope as Scope))].sort();
}

export function connectedDisclosures(m: ConnectedManifest): Disclosure[] {
  return m.disclosures.map((d) => ({ ...d, since: CONNECTED_DISCLOSURE_SINCE, gate: 'install' as const }));
}

/** What a partner is told about an app's agents. */
export const AGENT_NOTE =
  'Its agents only suggest. Each suggestion waits on the Suggestions page for someone in the firm to accept or dismiss it, and accepting acts as that person, with what they could do themselves. A partner or an admin can switch any agent off on this page.';

const KIND_WORDS: Record<AgentSpec['proposes'][number], string> = { task: 'tasks', deadline_chain: 'deadline chains' };

/**
 * Each agent as the consent document holds it: one `<key>:<kind>` per kind it
 * suggests, so a new kind is a widening and a dropped one only narrows.
 */
export function agentKeys(m: ConnectedManifest): string[] {
  return (m.agents ?? []).flatMap((a) => a.proposes.map((kind) => `${a.key}:${kind}`)).sort();
}

export function agentText(a: AgentSpec): string {
  return `${a.name}: ${a.description} It suggests ${a.proposes.map((k) => KIND_WORDS[k]).join(' and ')}.`;
}

/** What a partner is told about panels and actions, beside where they appear. */
export const PANEL_NOTE =
  'Its panels and actions show its own pages inside Lumilex, marked as coming from its host. Each sees the record a person has open, as that person, read-only and for five minutes at a time: never anything they could not open themselves.';

function actsAsText(m: ConnectedManifest): string {
  const service = m.serviceRole
    ? `A service account of its own with ${m.serviceRole} access, for the firm as a whole. It is not a person: it signs nothing and approves nothing.`
    : '';
  const delegate = 'Each person who connects it for themselves, seeing only what that person can, until they revoke it or leave the firm.';
  if (m.principal === 'service') return service;
  if (m.principal === 'delegate') return delegate;
  return `${service} Also ${delegate.charAt(0).toLowerCase()}${delegate.slice(1)}`;
}

/** What a partner reads before installing a connected app. */
export function connectedConsentDocument(m: ConnectedManifest, host: string): ConsentDocument {
  const scopes = manifestScopeList(m);
  const why = new Map(m.scopes.map((s) => [s.scope, s.why]));
  return {
    apps: [{ id: m.id, name: m.name, publisher: `${host} · Not reviewed` }],
    uses: scopeUses(scopes),
    scopes,
    scopeWhy: Object.fromEntries(scopes.map((s) => [s, why.get(s) ?? ''])),
    disclosures: connectedDisclosures(m),
    actsAs: actsAsText(m),
    access: m.principal === 'delegate' ? undefined : m.serviceRole,
    principal: m.principal,
    events: [...(m.events ?? [])].sort(),
    hosts: {
      redirect: [...m.redirectUris].sort(),
      webhook: [...(m.webhookHosts ?? [])].sort(),
      panel: placementHosts(m),
    },
    ...(placementKeys(m).length > 0 ? { placements: placementKeys(m) } : {}),
    ...(agentKeys(m).length > 0 ? { agents: agentKeys(m) } : {}),
    notes: [
      `Made by ${m.publisher.name} (${m.publisher.email}). Its privacy policy: ${m.privacyPolicy}`,
      'It is not part of Lumilex, and nobody who runs your Lumilex has reviewed it.',
      ...scopes.map((s) => `${s}: ${SCOPE_TEXT[s]}. ${why.get(s) ?? ''}`.trim()),
      ...(placementKeys(m).length > 0 ? [PANEL_NOTE, ...placementKeys(m).map(placementText)] : []),
      ...((m.agents ?? []).length > 0 ? [AGENT_NOTE, ...(m.agents ?? []).map(agentText)] : []),
    ],
  };
}

/**
 * What one person reads before connecting an installed app for themselves:
 * the scopes they grant (within what the firm granted), and that it acts as
 * them. Hashed like any consent; recorded as their own grant.
 */
export function delegateConsentDocument(m: ConnectedManifest, host: string, scopes: readonly Scope[]): ConsentDocument {
  const why = new Map(m.scopes.map((s) => [s.scope, s.why]));
  const sorted = [...scopes].sort();
  return {
    apps: [{ id: m.id, name: m.name, publisher: `${host} · Not reviewed` }],
    uses: scopeUses(sorted),
    scopes: sorted,
    scopeWhy: Object.fromEntries(sorted.map((s) => [s, why.get(s) ?? ''])),
    disclosures: connectedDisclosures(m),
    actsAs: 'You, for your own grant: it sees only what you can see, and stops when you revoke it here or leave the firm.',
    principal: 'delegate',
    hosts: { redirect: [...m.redirectUris].sort(), webhook: [], panel: [] },
    notes: [
      `Your firm installed it. Made by ${m.publisher.name}. Its privacy policy: ${m.privacyPolicy}`,
      'It is not part of Lumilex, and nobody who runs your Lumilex has reviewed it.',
    ],
  };
}

/** A connected app as the registry-shaped code that shows and decides apps sees it. */
export function connectedAppManifest(m: ConnectedManifest): AppManifest {
  return {
    id: m.id,
    name: m.name,
    kind: 'connected',
    category: 'integrations',
    icon: Plug,
    description: m.description,
    pages: [],
    uses: scopeUses(manifestScopeList(m)),
    sendsOut: connectedDisclosures(m),
    removable: true,
    requires: ['connected-apps'],
  };
}

/** Where an installed app's icon is kept, inside the firm's own prefix. */
export function connectedIconKey(appId: string): string {
  return `apps/${appId}/icon.png`;
}
