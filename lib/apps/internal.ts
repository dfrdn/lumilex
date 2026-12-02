import { z } from 'zod';
import { Code2 } from 'lucide-react';
import type { AppManifest, Disclosure } from './manifest';
import type { ConsentDocument } from './consent';
import { SCOPE_TEXT, scopeUses, validateScopes, scopeCovers, type Scope } from './scopes';
import { EVENT_TYPES, isEventType } from '@/lib/events/catalog';

/*
 * A firm's own app: software its developers write against the API
 * (docs/rfcs/0001-implementation-spec.md, D1). It has no manifest of its own.
 * What it is — a name, the scopes it reads and writes through, the access
 * level its service account acts at, where it sends what it reads — is what a
 * partner approved, so the consent document IS its manifest, and the two
 * convert into each other here. Pure and client-safe: the form builds the
 * same document the server hashes.
 *
 * Its id is `internal.<uuid>`, minted by the instance and never taken from a
 * request.
 */

export const INTERNAL_APP_ID = /^internal\.[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function isInternalAppId(id: string): boolean {
  return INTERNAL_APP_ID.test(id);
}

/** The access levels a service account acts at. Never partner, never super_user. */
export const SERVICE_ROLES = ['lawyer', 'finance', 'admin'] as const;
export type ServiceRole = (typeof SERVICE_ROLES)[number];

export const SERVICE_ROLE_TEXT: Record<ServiceRole, string> = {
  lawyer: 'Lawyer: the firm-wide records every lawyer sees, and no matter, since an app is on no matter’s team. Choose Finance or Admin for an app that reads matters',
  finance: 'Finance: invoices, payments and time records, and every matter',
  admin: 'Admin: every matter and the firm’s records, but not partner-only data',
};

/** The day the internal-app disclosure took its form; part of what is hashed. */
export const INTERNAL_DISCLOSURE_SINCE = '2026-12-01';
export const INTERNAL_DISCLOSURE_ID = 'internal-destination';

const HOSTNAME = /^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)(\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

/** What a person fills in to create or change an internal app. */
export const internalAppSpecSchema = z.object({
  name: z.string().trim().min(1).max(80),
  scopes: z.array(z.string().max(40)).min(1).max(30),
  role: z.enum(SERVICE_ROLES),
  /** Where the data goes, in the firm's own words: "Our own systems at …". Required. */
  disclosure: z.string().trim().min(10).max(300),
  webhookHosts: z.array(z.string().trim().toLowerCase().regex(HOSTNAME, 'A host name such as hooks.example.com')).max(10).default([]),
  eventTypes: z.array(z.string().max(60)).max(30).default([]),
});

export type InternalAppSpecInput = z.input<typeof internalAppSpecSchema>;

export interface InternalAppSpec {
  name: string;
  scopes: Scope[];
  role: ServiceRole;
  disclosure: string;
  webhookHosts: string[];
  eventTypes: string[];
}

export type InternalSpecCheck = { ok: true; spec: InternalAppSpec } | { ok: false; problems: string[] };

/** Parse and normalise a spec: scopes and events validated, every list sorted and de-duplicated. */
export function checkInternalSpec(input: unknown): InternalSpecCheck {
  const parsed = internalAppSpecSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, problems: parsed.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`) };
  }
  const scopes = validateScopes(parsed.data.scopes, { internal: true });
  if (!scopes.ok) return { ok: false, problems: scopes.problems };

  const problems: string[] = [];
  const events = [...new Set(parsed.data.eventTypes)].sort();
  for (const e of events) {
    if (!isEventType(e)) problems.push(`${e}: not an event`);
    else if (!scopeCovers(scopes.scopes, EVENT_TYPES[e])) problems.push(`${e}: needs ${EVENT_TYPES[e]}`);
  }
  if (problems.length > 0) return { ok: false, problems };

  return {
    ok: true,
    spec: {
      name: parsed.data.name,
      scopes: scopes.scopes,
      role: parsed.data.role,
      disclosure: parsed.data.disclosure,
      webhookHosts: [...new Set(parsed.data.webhookHosts)].sort(),
      eventTypes: events,
    },
  };
}

export function internalDisclosure(spec: Pick<InternalAppSpec, 'disclosure'>): Disclosure {
  return {
    id: INTERNAL_DISCLOSURE_ID,
    to: 'Your firm’s own systems',
    what: spec.disclosure,
    since: INTERNAL_DISCLOSURE_SINCE,
    gate: 'install',
  };
}

/**
 * The consent document for an internal app. The app's id in it is the word
 * `internal`, not the minted id: the document is read and hashed before the
 * id exists, and the installation row carries the id.
 */
export function internalConsentDocument(spec: InternalAppSpec): ConsentDocument {
  return {
    apps: [{ id: 'internal', name: spec.name, publisher: 'Your firm' }],
    uses: scopeUses(spec.scopes),
    scopes: [...spec.scopes],
    disclosures: [internalDisclosure(spec)],
    actsAs: `A service account with ${spec.role} access. ${SERVICE_ROLE_TEXT[spec.role]}. It is not a person: it signs nothing and approves nothing.`,
    access: spec.role,
    events: [...spec.eventTypes],
    hosts: { redirect: [], webhook: [...spec.webhookHosts], panel: [] },
    notes: [
      ...spec.scopes.map((s) => `${s}: ${SCOPE_TEXT[s]}.`),
      'Its keys are shown once, expire, and can be revoked at any time.',
    ],
  };
}

/** The spec a stored consent document describes, or null when it is not an internal app's. */
export function specFromDocument(doc: ConsentDocument | null | undefined): InternalAppSpec | null {
  if (!doc || !doc.access || doc.apps.length !== 1) return null;
  const destination = doc.disclosures.find((d) => d.id === INTERNAL_DISCLOSURE_ID);
  if (!destination) return null;
  const check = checkInternalSpec({
    name: doc.apps[0].name,
    scopes: doc.scopes,
    role: doc.access,
    disclosure: destination.what,
    webhookHosts: doc.hosts.webhook,
    eventTypes: doc.events ?? [],
  });
  return check.ok ? check.spec : null;
}

/** A manifest for the registry-shaped code that shows and decides apps. */
export function internalManifest(appId: string, spec: InternalAppSpec): AppManifest {
  return {
    id: appId,
    name: spec.name,
    kind: 'internal',
    category: 'integrations',
    icon: Code2,
    description: `Your firm’s own software, acting through the API at ${spec.role} access.`,
    pages: [],
    uses: scopeUses(spec.scopes),
    sendsOut: [internalDisclosure(spec)],
    removable: true,
    requires: ['developer-api'],
  };
}
