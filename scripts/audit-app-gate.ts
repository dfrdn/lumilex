import * as fs from 'fs';
import * as path from 'path';
import { APPS } from '../lib/apps/registry';
import { ENTITY_APP, appForApiPath, appGateForPath } from '../lib/apps/paths';
import type { AppManifest } from '../lib/apps/manifest';

/**
 * CI check for the app gate (docs/rfcs/0001-implementation-spec.md, B5): a firm
 * that has removed an app gets 404 on every page and every API method of it,
 * so every one of them has to ask.
 *
 *   1. Every exported handler under an app's `apiPrefixes` calls
 *      `refuseUnlessAppInstalled(…, '<app id>')` (or `requireAppInstalled`),
 *      directly or through one helper in its own file, or is a CRON_SECRET
 *      handler fanning out with `forEachFirmWithFeature('<key>')`.
 *   2. Every page of an app with a switch — each href it lists and every
 *      `page.tsx` under its `routePrefixes` — has `requireAppInstalled('<id>')`
 *      in its own file or an ancestor `layout.tsx`, or an
 *      `isFeatureAvailable(…, '<key>')` check (the drafting and AI pages), or
 *      is `app/admin/[entity]` with the table in `ENTITY_APP` and the gate in
 *      that page and its API.
 *   3. The admin detail drawer, `app/admin/detail/[entity]/[id]`, calls
 *      `requireEntityAppInstalled` when any table it serves is in `ENTITY_APP`.
 *
 * Syntactic on purpose, like audit-ai-gate.ts: it cannot be argued with, and a
 * new route under an app fails until it asks. A handler or page this cannot
 * read is a failure, not a pass. The allowlist is keyed `<route> <METHOD>` and
 * is empty.
 *
 * Exits 1 on any finding. Run:
 *   npx tsx scripts/audit-app-gate.ts
 */

const ROOT = path.resolve(__dirname, '..');
const APP_DIR = path.join(ROOT, 'app');
const API_DIR = path.join(APP_DIR, 'api');

const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'] as const;
const METHOD_RE = `(?:${METHODS.join('|')})`;
const HANDLER = new RegExp(
  `^export\\s+(?:async\\s+)?function\\s+(${METHOD_RE})\\b|^export\\s+const\\s+(${METHOD_RE})\\s*=`,
  'gm',
);

/** Handlers excused from the gate, keyed `<route> <METHOD>`, grouped by reason. Empty, and it should stay so. */
const ALLOWLIST: Record<string, readonly string[]> = {};
const ALLOWED = new Set(Object.values(ALLOWLIST).flat());

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function* walk(dir: string, name: string): Generator<string> {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) yield* walk(p, name);
    else if (entry.name === name) yield p;
  }
}

/** The body of the function whose signature starts at `from` (see audit-route-auth.ts for the two traps). */
function functionBody(src: string, from: number): string | null {
  const open = src.indexOf('(', from);
  if (open === -1) return null;
  let depth = 0;
  let i = open;
  for (; i < src.length; i++) {
    if (src[i] === '(') depth++;
    else if (src[i] === ')' && --depth === 0) break;
  }
  if (i >= src.length) return null;
  let angle = 0;
  let j = i + 1;
  for (; j < src.length; j++) {
    const c = src[j];
    if (c === '<') angle++;
    else if (c === '>') angle--;
    else if (c === '{' && angle <= 0) break;
  }
  if (j >= src.length) return null;
  depth = 0;
  for (let k = j; k < src.length; k++) {
    if (src[k] === '{') depth++;
    else if (src[k] === '}' && --depth === 0) return src.slice(j, k + 1);
  }
  return null;
}

/** The signals that a body asks whether `app` is installed. */
function asksFor(app: AppManifest, body: string): boolean {
  const id = esc(app.id);
  if (new RegExp(`refuseUnlessAppInstalled\\([^;]*?'${id}'\\s*\\)`).test(body)) return true;
  if (new RegExp(`requireAppInstalled\\(\\s*'${id}'`).test(body)) return true;
  if (app.feature && /CRON_SECRET/.test(body) && new RegExp(`forEachFirmWithFeature\\(\\s*'${esc(app.feature)}'`).test(body)) {
    return true;
  }
  return false;
}

/** The gate in `body`, or in one local helper it calls. */
function handlerAsks(app: AppManifest, src: string, body: string): boolean {
  if (asksFor(app, body)) return true;
  const called = new Set(Array.from(body.matchAll(/\b(\w+)\s*\(/g), (m) => m[1]));
  for (const name of called) {
    for (const pattern of [`(?:async\\s+)?function\\s+${name}\\s*\\(`, `const\\s+${name}\\s*=\\s*(?:async\\s*)?\\(`]) {
      const decl = new RegExp(pattern).exec(src);
      if (!decl) continue;
      const helper = functionBody(src, decl.index);
      if (helper && asksFor(app, helper)) return true;
    }
  }
  return false;
}

// ── Pages ────────────────────────────────────────────────────────────

interface PageFile {
  file: string;
  /** The URL pattern, route groups dropped: `/dashboard/library`, `/admin/[entity]`. */
  route: string;
}

function pageRoute(file: string): string {
  const segments = path.relative(APP_DIR, path.dirname(file)).split(path.sep).filter(Boolean);
  return `/${segments.filter((s) => !/^\(.*\)$/.test(s)).join('/')}`.replace(/\/$/, '') || '/';
}

const PAGES: PageFile[] = [...walk(APP_DIR, 'page.tsx')]
  .filter((f) => !f.startsWith(API_DIR))
  .map((file) => ({ file, route: pageRoute(file) }));

/** The page file serving `href`: a static match first, then one with dynamic segments. */
function pageFor(href: string): PageFile | null {
  const parts = href.split(/[?#]/)[0].split('/').filter(Boolean);
  const matches = PAGES.filter((p) => {
    const segs = p.route.split('/').filter(Boolean);
    if (segs.length !== parts.length) return false;
    return segs.every((s, i) => s === parts[i] || /^\[[^.]+\]$/.test(s));
  });
  matches.sort((a, b) => (a.route.match(/\[/g)?.length ?? 0) - (b.route.match(/\[/g)?.length ?? 0));
  return matches[0] ?? null;
}

/** The page's own source and every ancestor layout's, up to `app/`. */
function pageAndLayouts(file: string): string[] {
  const sources = [fs.readFileSync(file, 'utf8')];
  for (let dir = path.dirname(file); dir.startsWith(APP_DIR); dir = path.dirname(dir)) {
    const layout = path.join(dir, 'layout.tsx');
    if (fs.existsSync(layout)) sources.push(fs.readFileSync(layout, 'utf8'));
    if (dir === APP_DIR) break;
  }
  return sources;
}

function pageAsks(app: AppManifest, page: PageFile): boolean {
  const id = esc(app.id);
  const key = app.feature ? esc(app.feature) : null;
  return pageAndLayouts(page.file).some(
    (src) =>
      new RegExp(`requireAppInstalled\\(\\s*'${id}'`).test(src) ||
      (key !== null && new RegExp(`isFeatureAvailable\\([^)]*'${key}'\\s*\\)`).test(src)),
  );
}

const ENTITY_PAGE = path.join(APP_DIR, 'admin', '[entity]', 'page.tsx');
const ENTITY_API = path.join(API_DIR, 'admin', '[entity]', 'route.ts');
const DETAIL_PAGE = path.join(APP_DIR, 'admin', 'detail', '[entity]', '[id]', 'page.tsx');

/** The drawer's problem, or null: it serves a table of a switchable app without asking. Throws when unreadable. */
function detailDrawerProblem(): string | null {
  const src = fs.readFileSync(DETAIL_PAGE, 'utf8');
  const set = /const\s+VALID_ENTITIES\s*=\s*new\s+Set\(\[([^\]]*)\]\)/.exec(src);
  if (!set) throw new Error(`${path.relative(ROOT, DETAIL_PAGE)}: no VALID_ENTITIES set literal`);
  const gated = [...set[1].matchAll(/'([^']+)'/g)].map((m) => m[1]).filter((e) => e in ENTITY_APP);
  if (gated.length === 0 || /requireEntityAppInstalled\(/.test(src)) return null;
  return `page   ${path.relative(ROOT, DETAIL_PAGE)} serves ${gated.join(', ')} without requireEntityAppInstalled`;
}

function entityGated(app: AppManifest, href: string): string | null {
  const entity = href.split(/[?#]/)[0].split('/').filter(Boolean)[1];
  if (ENTITY_APP[entity] !== app.id) return `${href}: '${entity}' is not in ENTITY_APP under ${app.id}`;
  if (!/requireEntityAppInstalled\(/.test(fs.readFileSync(ENTITY_PAGE, 'utf8'))) {
    return `${path.relative(ROOT, ENTITY_PAGE)} does not call requireEntityAppInstalled`;
  }
  const api = fs.readFileSync(ENTITY_API, 'utf8');
  let m: RegExpExecArray | null;
  HANDLER.lastIndex = 0;
  while ((m = HANDLER.exec(api)) !== null) {
    const body = functionBody(api, m.index + m[0].length - 1);
    if (!body || !/refuseUnlessEntityAppInstalled\(/.test(body)) {
      return `${path.relative(ROOT, ENTITY_API)} ${m[1] ?? m[2]} does not call refuseUnlessEntityAppInstalled`;
    }
  }
  return null;
}

// ── Main ─────────────────────────────────────────────────────────────

function main(): void {
  const findings: string[] = [];
  const unparsed: string[] = [];
  let handlers = 0;
  let pagesChecked = 0;

  for (const app of APPS) {
    for (const prefix of app.apiPrefixes ?? []) {
      const dir = path.join(API_DIR, prefix);
      if (!fs.existsSync(dir)) {
        findings.push(`${app.id}: apiPrefix '${prefix}' has no directory under app/api`);
        continue;
      }
      for (const file of walk(dir, 'route.ts')) {
        const rel = path.relative(ROOT, file);
        // A deeper prefix of another app owns its own subtree.
        if (appForApiPath(rel)?.id !== app.id) continue;
        const src = fs.readFileSync(file, 'utf8');
        let found = 0;
        HANDLER.lastIndex = 0;
        for (let m = HANDLER.exec(src); m !== null; m = HANDLER.exec(src)) {
          const method = m[1] ?? m[2];
          found++;
          handlers++;
          const body = functionBody(src, m.index + m[0].length - 1);
          if (body === null) {
            unparsed.push(`${rel} ${method}`);
            continue;
          }
          if (handlerAsks(app, src, body) || ALLOWED.has(`${rel} ${method}`)) continue;
          findings.push(`${method.padEnd(7)} ${rel} — no refuseUnlessAppInstalled(…, '${app.id}')`);
        }
        if (found === 0) unparsed.push(`${rel} (no exported handler recognised)`);
      }
    }

    if (!app.feature) continue;
    const routes = new Set<string>();
    for (const href of app.pages) routes.add(href.split(/[?#]/)[0]);
    for (const page of PAGES) {
      if ((app.routePrefixes ?? []).some((p) => page.route === p || page.route.startsWith(`${p}/`))) routes.add(page.route);
    }
    for (const href of routes) {
      const page = PAGES.find((p) => p.route === href) ?? pageFor(href);
      if (!page) {
        unparsed.push(`${app.id}: no page.tsx serves ${href}`);
        continue;
      }
      pagesChecked++;
      if (page.file === ENTITY_PAGE) {
        const problem = entityGated(app, href);
        if (problem) findings.push(problem);
        continue;
      }
      // A page another app's prefix owns is that app's to gate.
      const owner = appGateForPath(page.route);
      if (owner && owner.id !== app.id) continue;
      if (!pageAsks(app, page)) {
        findings.push(`page   ${path.relative(ROOT, page.file)} (${href}) — no requireAppInstalled('${app.id}') here or in a layout above`);
      }
    }
  }

  try {
    const problem = detailDrawerProblem();
    if (problem) findings.push(problem);
    pagesChecked++;
  } catch (err) {
    unparsed.push((err as Error).message);
  }

  if (findings.length === 0 && unparsed.length === 0) {
    console.log(`audit-app-gate: clean (${handlers} handlers and ${pagesChecked} pages across ${APPS.filter((a) => a.feature).length} switchable apps)`);
    process.exit(0);
  }
  if (unparsed.length > 0) {
    console.error(`✗ ${unparsed.length} thing(s) this check could not read:\n`);
    for (const u of unparsed) console.error(`  ${u}`);
    console.error('\nTeach the parser the new shape — do not allowlist it.\n');
  }
  if (findings.length > 0) {
    console.error(`✗ ${findings.length} ungated page(s) or handler(s):\n`);
    for (const f of findings) console.error(`  ${f}`);
    console.error(
      '\nA firm that removed the app must get 404 here. In a handler, after the session:\n' +
        "  const notInstalled = await refuseUnlessAppInstalled(session.firmId, '<app id>');\n" +
        '  if (notInstalled) return notInstalled;\n' +
        "In a page, a layout.tsx above it calling requireAppInstalled('<app id>') (lib/apps/gate.ts).\n",
    );
  }
  process.exit(1);
}

main();
