import type { AppManifest } from './manifest';
import { APPS } from './registry';

/*
 * Which app owns a path, pure and client-safe. A switchable app's pages,
 * `/admin/[entity]` tables and API directories answer 404 while it is off;
 * these say which app to ask (lib/apps/gate.ts does the asking).
 *
 * Prefixes match whole segments: `/dashboard/cases` owns `/dashboard/cases`
 * and `/dashboard/cases/abc`, never `/dashboard/casesx`. The longest prefix
 * wins, so an app can own a path inside another's.
 */

/** Whether `path` is `prefix` or below it, segment by segment. */
export function underPrefix(path: string, prefix: string): boolean {
  if (prefix === '/' || prefix === '') return true;
  return path === prefix || path.startsWith(prefix.endsWith('/') ? prefix : `${prefix}/`);
}

function strip(pathname: string): string {
  const bare = pathname.split(/[?#]/)[0] || '/';
  return bare.length > 1 && bare.endsWith('/') ? bare.slice(0, -1) : bare;
}

function longest(
  path: string,
  prefixesOf: (app: AppManifest) => readonly string[] | undefined,
): AppManifest | null {
  let best: { app: AppManifest; length: number } | null = null;
  for (const app of APPS) {
    if (!app.feature) continue;
    for (const prefix of prefixesOf(app) ?? []) {
      if (underPrefix(path, prefix) && (!best || prefix.length > best.length)) best = { app, length: prefix.length };
    }
  }
  return best?.app ?? null;
}

/**
 * The switchable app whose pages include `pathname`, or null when no app's
 * switch covers it. The admin detail drawer (`/admin/detail/<table>/<id>`)
 * belongs to the app owning the table.
 */
export function appGateForPath(pathname: string): AppManifest | null {
  const path = strip(pathname);
  const owner = longest(path, (app) => app.routePrefixes);
  if (owner) return owner;
  const drawer = /^\/admin\/detail\/([^/]+)(?:\/|$)/.exec(path);
  const appId = drawer ? appForAdminEntity(drawer[1]) : null;
  return appId ? (APPS.find((app) => app.id === appId) ?? null) : null;
}

/**
 * The switchable app owning an API route, given its path under `app/api/`
 * (`trademark/[id]/files`, or a request path `/api/trademark/abc/files`).
 */
export function appForApiPath(path: string): AppManifest | null {
  const rel = strip(path).replace(/^\/?(?:app\/)?api\//, '').replace(/^\//, '').replace(/\/route\.ts$/, '');
  return longest(`/${rel}`, (app) => app.apiPrefixes?.map((p) => `/${p}`));
}

/** Which app owns each `/admin/[entity]` table that belongs to one. */
export const ENTITY_APP: Readonly<Record<string, string>> = Object.fromEntries(
  APPS.flatMap((app) => (app.adminEntities ?? []).map((entity) => [entity, app.id] as const)),
);

/** The app owning an `/admin/[entity]` table, or null for a table every firm has. */
export function appForAdminEntity(entity: string): string | null {
  return Object.prototype.hasOwnProperty.call(ENTITY_APP, entity) ? ENTITY_APP[entity] : null;
}
