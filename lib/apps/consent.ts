import type { DataKind, Disclosure, AppManifest } from './manifest';
import type { ServiceRole } from './internal';
import { GRANDFATHERED_ON, disclosureGate } from './registry';

/*
 * What a partner is shown before an app is installed, and what they agreed to
 * (docs/rfcs/0001-implementation-spec.md, 0.6). Pure and client-safe; the hash
 * itself is taken on the server (consent-hash.ts).
 *
 * The confirm button posts back the hash of the document it rendered, and a
 * differing hash is refused (409 `consent_stale`), so what was approved is
 * exactly what was read.
 */

export interface ConsentApp {
  id: string;
  name: string;
  /** "Built in", or for a third-party app its manifest host. */
  publisher: string;
}

export interface ConsentDocument {
  apps: ConsentApp[];
  uses: DataKind[];
  scopes: string[];
  disclosures: Disclosure[];
  /** Who the app acts as. Built-ins act as nobody: they are the firm's own code. */
  actsAs?: string;
  /** The access level its service account acts at, for an app that has one. */
  access?: ServiceRole;
  /** For a connected app: whether it acts as its own account, as each person who connects it, or both. */
  principal?: 'service' | 'delegate' | 'both';
  /** For a connected app: why it asks for each scope, in its maker's words. */
  scopeWhy?: Record<string, string>;
  /** The events it subscribes to, for an app that receives them. */
  events?: string[];
  /** For a connected app: where it shows itself, as `panel:matter` or `action:deliverable` (lib/apps/panels.ts). */
  placements?: string[];
  /** For a connected app: its agents, one `<key>:<kind>` per kind each suggests (lib/apps/connected-manifest.ts). */
  agents?: string[];
  hosts: { redirect: string[]; webhook: string[]; panel: string[] };
  notes: string[];
}

/** The consent document for one install unit (lib/apps/install-unit.ts). */
export function consentDocument(unit: readonly AppManifest[]): ConsentDocument {
  const uses = new Set<DataKind>();
  const disclosures = new Map<string, Disclosure>();
  for (const app of unit) {
    for (const u of app.uses) uses.add(u);
    for (const d of app.sendsOut) if (!disclosures.has(d.id)) disclosures.set(d.id, d);
  }
  const notes: string[] = [];
  if (unit.length > 1) {
    notes.push(
      `These apps share one switch, so they are installed and removed together: ${unit.map((a) => a.name).join(', ')}.`,
    );
  }
  return {
    apps: unit.map((a) => ({ id: a.id, name: a.name, publisher: 'Built in' })),
    uses: [...uses],
    scopes: [],
    disclosures: [...disclosures.values()],
    hosts: { redirect: [], webhook: [], panel: [] },
    notes,
  };
}

/** JSON with every object's keys sorted and every array sorted, so equal documents hash equal. */
export function canonicalConsentJson(value: unknown): string {
  return JSON.stringify(canonical(value));
}

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value
      .map(canonical)
      .map((v) => [JSON.stringify(v), v] as const)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([, v]) => v);
  }
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value as Record<string, unknown>)
        .filter((k) => (value as Record<string, unknown>)[k] !== undefined)
        .sort()
        .map((k) => [k, canonical((value as Record<string, unknown>)[k])]),
    );
  }
  return value;
}

/** The parts of a disclosure a partner judges: who, what, where, why and how long. */
function disclosureContent(d: Disclosure): string {
  return canonicalConsentJson({
    id: d.id, to: d.to, what: d.what, purpose: d.purpose, retention: d.retention, location: d.location,
  });
}

export function sameDisclosure(a: Disclosure, b: Disclosure): boolean {
  return disclosureContent(a) === disclosureContent(b);
}

export interface ConsentDiff {
  addedApps: ConsentApp[];
  removedApps: ConsentApp[];
  addedUses: DataKind[];
  removedUses: DataKind[];
  addedScopes: string[];
  removedScopes: string[];
  addedDisclosures: Disclosure[];
  removedDisclosures: Disclosure[];
  /** Same id, new recipient, words, purpose, retention or place. */
  changedDisclosures: { before: Disclosure; after: Disclosure }[];
  /** Redirect addresses, webhook hosts and panel hosts, each as `<kind> <value>`. */
  addedHosts: string[];
  removedHosts: string[];
  addedEvents: string[];
  removedEvents: string[];
  /** A panel or action on a kind of record it did not appear on before is a widening. */
  addedPlacements: string[];
  removedPlacements: string[];
  /** An agent, or a kind of suggestion an agent makes, that was not approved is a widening. */
  addedAgents: string[];
  removedAgents: string[];
  /** A different access level, or a different answer to who it acts as. */
  actsAsChanged: boolean;
  /** Anything that reaches further than what was granted. */
  widens: boolean;
}

/** What changed between the document a partner approved and today's. */
export function diffConsent(granted: ConsentDocument | null, current: ConsentDocument): ConsentDiff {
  const g: ConsentDocument = granted ?? {
    apps: [], uses: [], scopes: [], disclosures: [], hosts: { redirect: [], webhook: [], panel: [] }, notes: [],
  };
  const notIn = <T>(xs: readonly T[], ys: readonly T[], key: (x: T) => string) => {
    const keys = new Set(ys.map(key));
    return xs.filter((x) => !keys.has(key(x)));
  };
  const byId = (d: { id: string }) => d.id;
  const self = (x: string) => x;

  const before = new Map(g.disclosures.map((d) => [d.id, d]));
  const changedDisclosures = current.disclosures
    .filter((d) => before.has(d.id) && !sameDisclosure(before.get(d.id)!, d))
    .map((d) => ({ before: before.get(d.id)!, after: d }));

  const hostList = (d: ConsentDocument) => [
    ...d.hosts.redirect.map((h) => `redirect ${h}`),
    ...d.hosts.webhook.map((h) => `webhook ${h}`),
    ...d.hosts.panel.map((h) => `panel ${h}`),
  ];
  const actsAsChanged = (g.access ?? null) !== (current.access ?? null) || (g.principal ?? null) !== (current.principal ?? null);

  const diff = {
    addedApps: notIn(current.apps, g.apps, byId),
    removedApps: notIn(g.apps, current.apps, byId),
    addedUses: notIn(current.uses, g.uses, self),
    removedUses: notIn(g.uses, current.uses, self),
    addedScopes: notIn(current.scopes, g.scopes, self),
    removedScopes: notIn(g.scopes, current.scopes, self),
    addedDisclosures: notIn(current.disclosures, g.disclosures, byId),
    removedDisclosures: notIn(g.disclosures, current.disclosures, byId),
    changedDisclosures,
    addedHosts: notIn(hostList(current), hostList(g), self),
    removedHosts: notIn(hostList(g), hostList(current), self),
    addedEvents: notIn(current.events ?? [], g.events ?? [], self),
    removedEvents: notIn(g.events ?? [], current.events ?? [], self),
    addedPlacements: notIn(current.placements ?? [], g.placements ?? [], self),
    removedPlacements: notIn(g.placements ?? [], current.placements ?? [], self),
    addedAgents: notIn(current.agents ?? [], g.agents ?? [], self),
    removedAgents: notIn(g.agents ?? [], current.agents ?? [], self),
    actsAsChanged,
  };
  return {
    ...diff,
    widens:
      diff.addedApps.length + diff.addedUses.length + diff.addedScopes.length +
        diff.addedDisclosures.length + diff.changedDisclosures.length +
        diff.addedHosts.length + diff.addedEvents.length + diff.addedPlacements.length +
        diff.addedAgents.length > 0 || actsAsChanged,
  };
}

// ── What an installation has granted ─────────────────────────────────

export interface InstallationGrant {
  origin: 'consent' | 'provisioned' | 'migrated';
  /** As shown when granted; null only for a 'migrated' installation. */
  grantedDisclosures: Disclosure[] | null;
}

/**
 * The disclosures an installation counts as granted. One carried over from the
 * operator's switch with no recorded grant counts as having granted every
 * disclosure of its apps dated on or before {@link GRANDFATHERED_ON}; its first
 * consent action writes the grant out explicitly.
 */
export function effectiveGrant(installation: InstallationGrant, unitDisclosures: readonly Disclosure[]): Disclosure[] {
  if (installation.grantedDisclosures) return installation.grantedDisclosures;
  if (installation.origin === 'migrated') return unitDisclosures.filter((d) => d.since <= GRANDFATHERED_ON);
  return [];
}

/** Whether the installation has granted this disclosure in its current form. */
export function disclosureGranted(installation: InstallationGrant, unitDisclosures: readonly Disclosure[], disclosure: Disclosure): boolean {
  return effectiveGrant(installation, unitDisclosures).some((g) => sameDisclosure(g, disclosure));
}

/**
 * Whether every disclosure installing grants is still granted in the form the
 * app now describes. A new recipient, or a changed what or where, on an
 * install-gated disclosure makes it `needs_reconsent`; the feature is off until
 * a partner approves again. Call-gated disclosures never do: the app runs
 * without them.
 */
export function consentState(unitDisclosures: readonly Disclosure[], installation: InstallationGrant): 'ok' | 'needs_reconsent' {
  const required = unitDisclosures.filter((d) => disclosureGate(d) === 'install');
  return required.every((d) => disclosureGranted(installation, unitDisclosures, d)) ? 'ok' : 'needs_reconsent';
}

/** The grant written on install, approval or re-consent: every install-gated disclosure, plus call grants that still hold. */
export function grantOnConsent(unitDisclosures: readonly Disclosure[], previous: InstallationGrant | null): Disclosure[] {
  const install = unitDisclosures.filter((d) => disclosureGate(d) === 'install');
  const keptCalls = previous
    ? unitDisclosures.filter((d) => disclosureGate(d) === 'call' && disclosureGranted(previous, unitDisclosures, d))
    : [];
  return [...install, ...keptCalls];
}

/** The grant written when a partner grants one call-gated disclosure. */
export function grantWithDisclosure(unitDisclosures: readonly Disclosure[], previous: InstallationGrant, disclosure: Disclosure): Disclosure[] {
  const kept = effectiveGrant(previous, unitDisclosures).filter(
    (g) => g.id !== disclosure.id && unitDisclosures.some((d) => sameDisclosure(d, g)),
  );
  return [...kept, disclosure];
}
