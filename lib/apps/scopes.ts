import type { DataKind } from './manifest';

/*
 * What an app may be granted over the API (docs/rfcs/0001-implementation-spec.md,
 * 0.2). Pure and client-safe: the consent screen lists these words, and the
 * API checks every request against them.
 *
 * `<resource>:<action>`, the resource a DataKind. No wildcard and no delete
 * scope. `write` does not imply `read`: an app that writes tasks and reads
 * them asks for both. `files:content` implies `files:read`, because a
 * download is meaningless without knowing which file.
 */

export const SCOPES = [
  'clients:read',
  'matters:read',
  'matters:write',
  'subjects:read',
  'deliverables:read',
  'deliverables:write',
  'tasks:read',
  'tasks:write',
  'calendar:read',
  'files:read',
  'files:content',
  'files:write',
  'time:read',
  'invoices:read',
  'people:read',
  'library:read',
  'webhooks:manage',
  'proposals:write',
] as const;

export type Scope = (typeof SCOPES)[number];

export function isScope(value: string): value is Scope {
  return (SCOPES as readonly string[]).includes(value);
}

/** Each scope, as the consent screen says it. */
export const SCOPE_TEXT: Record<Scope, string> = {
  'clients:read': 'Client names, codes and contacts',
  'matters:read': 'Matters, their team and status',
  'matters:write': 'Change the matter fields the API lists, never fee terms',
  'subjects:read': 'Companies, marks and cases, with their stored status. Never TIN, ID numbers or addresses',
  'deliverables:read': 'Deliverables: status, assignee and due dates',
  'deliverables:write': 'Move deliverables through their usual statuses',
  'tasks:read': 'Tasks',
  'tasks:write': 'Create and update tasks',
  'calendar:read': 'Hearings, meetings and deadlines',
  'files:read': 'File details only: names, dates and which matter',
  'files:content': 'The documents themselves. Each download is recorded',
  'files:write': 'Upload files to matters',
  'time:read': 'Time records',
  'invoices:read': 'Invoices and payments',
  'people:read': 'Staff names, roles and emails. Never salaries',
  'library:read': 'Published handbook pages and the law',
  'webhooks:manage': 'Its own webhook endpoints',
  'proposals:write': 'File suggestions for a person to accept or decline',
};

/** The record each scope is about. */
export function scopeResource(scope: Scope): DataKind | 'webhooks' | 'proposals' {
  return scope.slice(0, scope.indexOf(':')) as DataKind | 'webhooks' | 'proposals';
}

/** The DataKinds a set of scopes touches, for the consent screen's "It will see". */
export function scopeUses(scopes: readonly Scope[]): DataKind[] {
  const out = new Set<DataKind>();
  for (const s of scopes) {
    const r = scopeResource(s);
    if (r !== 'webhooks' && r !== 'proposals') out.add(r);
  }
  return [...out];
}

/** Whether `held` covers `required`: exactly, or `files:content` covering `files:read`. */
export function scopeCovers(held: readonly string[], required: Scope): boolean {
  if (held.includes(required)) return true;
  return required === 'files:read' && held.includes('files:content');
}

/**
 * What a key may use now: every scope both the key and the firm's grant
 * cover. The same test /api/v1 applies to an endpoint's scope, so a key
 * holding `files:content` under a grant narrowed to `files:read` keeps
 * `files:read` rather than losing both.
 */
export function effectiveScopes(keyScopes: readonly string[], grantedScopes: readonly string[]): Scope[] {
  return SCOPES.filter((s) => scopeCovers(keyScopes, s) && scopeCovers(grantedScopes, s));
}

/**
 * What a built-in app may do through lib/core, derived from its manifest
 * (docs/rfcs/0001-implementation-spec.md, 0.2 and F3): `<kind>:read` for
 * every record it uses, `<kind>:write` for each it writes. A kind with no such
 * scope (expenses, settings, audit) gives none: those never go through core.
 */
export function manifestScopes(manifest: { uses: readonly DataKind[]; writes?: readonly DataKind[] }): Scope[] {
  const out = new Set<Scope>();
  for (const kind of manifest.uses) {
    const read = `${kind}:read`;
    if (isScope(read)) out.add(read);
  }
  for (const kind of manifest.writes ?? []) {
    const write = `${kind}:write`;
    if (isScope(write)) out.add(write);
  }
  return [...out].sort();
}

/** Records no app is ever granted: the firm's settings, its audit trail and its expenses. */
export const NEVER_GRANTABLE: readonly DataKind[] = ['settings', 'audit', 'expenses'];

export interface ScopeRules {
  /** The app runs agents: it may only read, file suggestions and manage its webhooks. */
  agents?: boolean;
  /** A firm's own internal app: it files no suggestions (agent apps do). */
  internal?: boolean;
}

export type ScopeCheck = { ok: true; scopes: Scope[] } | { ok: false; problems: string[] };

/** Validate a requested scope list: known, grantable and allowed for this kind of app. Sorted, de-duplicated. */
export function validateScopes(requested: readonly string[], rules: ScopeRules = {}): ScopeCheck {
  const problems: string[] = [];
  const out = new Set<Scope>();
  for (const raw of requested) {
    const resource = raw.split(':')[0] as DataKind;
    if (NEVER_GRANTABLE.includes(resource)) {
      problems.push(`${raw}: ${resource} is never granted to an app`);
      continue;
    }
    if (!isScope(raw)) {
      problems.push(`${raw}: not a scope`);
      continue;
    }
    if (rules.agents && !(raw.endsWith(':read') || raw === 'proposals:write' || raw === 'webhooks:manage')) {
      problems.push(`${raw}: an app with agents may only read, file suggestions and manage its webhooks`);
      continue;
    }
    if (rules.internal && raw === 'proposals:write') {
      problems.push(`${raw}: only an app with agents files suggestions`);
      continue;
    }
    out.add(raw);
  }
  if (problems.length > 0) return { ok: false, problems };
  if (out.size === 0) return { ok: false, problems: ['at least one scope is needed'] };
  return { ok: true, scopes: [...out].sort() };
}
