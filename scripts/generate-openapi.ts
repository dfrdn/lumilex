import * as fs from 'fs';
import * as path from 'path';
import { buildOpenApi, removedFrom, surface } from '../lib/api/v1/openapi';
import { endpoints } from '../lib/api/v1/endpoints';
import { routeDirOf, type EndpointDefinition } from '../lib/api/v1/endpoint';

/**
 * The public API's document and its ratchet (`npm run verify:api`).
 *
 * Writes public/api/v1/openapi.json from the endpoint registry
 * (lib/api/v1/endpoints.ts). With `--check` it writes nothing and fails when:
 *
 *   - the document on disk is not what the registry produces (regenerate);
 *   - a route file under app/api/v1 exports a handler that is not
 *     `withApi(endpoints.<name>, …)`, or names an endpoint of another method
 *     or another path: the scope check lives in withApi, so a handler outside
 *     it reaches the firm's records with no scope at all;
 *   - a route file imports `@/lib/supabase` or `@/lib/supabase-server`: a v1
 *     handler reads as the app (`ctx.db`), never as the service role and never
 *     off a cookie;
 *   - an endpoint has no route, or two routes claim one;
 *   - the document has lost anything spec.snapshot.json records — a path, a
 *     field, an enum value, a status. That is a breaking change, and breaking
 *     changes go in a v2.
 *
 * `--write-snapshot` records the current surface after an intended addition.
 *
 * Usage:
 *   npx tsx scripts/generate-openapi.ts [--check | --write-snapshot]
 */

const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'public/api/v1/openapi.json');
const SNAPSHOT = path.join(ROOT, 'lib/api/v1/spec.snapshot.json');
const API_DIR = path.join(ROOT, 'app/api/v1');

const HANDLER = /^export\s+(?:async\s+)?function\s+(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\b|^export\s+const\s+(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s*=\s*(.*)$/gm;
const FORBIDDEN_IMPORT = /from\s+['"]@\/lib\/supabase(?:-server)?['"]/;

function render(): string {
  return `${JSON.stringify(buildOpenApi(), null, 2)}\n`;
}

function* walk(dir: string): Generator<string> {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) yield* walk(p);
    else if (entry.name === 'route.ts') yield p;
  }
}

function checkRoutes(): string[] {
  const problems: string[] = [];
  const claimed = new Map<string, string>();
  const byKey = endpoints as Record<string, EndpointDefinition>;

  for (const file of walk(API_DIR)) {
    const rel = path.relative(ROOT, file);
    const dir = path.relative(API_DIR, path.dirname(file));
    const src = fs.readFileSync(file, 'utf8');
    if (FORBIDDEN_IMPORT.test(src)) problems.push(`${rel}: imports a Supabase client; read as the app through ctx.db`);

    let found = 0;
    HANDLER.lastIndex = 0;
    for (let m = HANDLER.exec(src); m !== null; m = HANDLER.exec(src)) {
      found++;
      const method = m[1] ?? m[2];
      const init = m[3] ?? '';
      const wrapped = /^withApi\(\s*endpoints\.(\w+)\s*,/.exec(init);
      if (!wrapped) {
        problems.push(`${rel} ${method}: not withApi(endpoints.<name>, …)`);
        continue;
      }
      const def = byKey[wrapped[1]];
      if (!def) { problems.push(`${rel} ${method}: endpoints.${wrapped[1]} does not exist`); continue; }
      if (def.method !== method) problems.push(`${rel} ${method}: endpoints.${wrapped[1]} is ${def.method}`);
      if (routeDirOf(def.path) !== dir) problems.push(`${rel} ${method}: endpoints.${wrapped[1]} is ${def.path}`);
      const prior = claimed.get(wrapped[1]);
      if (prior) problems.push(`${rel} ${method}: endpoints.${wrapped[1]} is already served by ${prior}`);
      claimed.set(wrapped[1], `${rel} ${method}`);
    }
    if (found === 0) problems.push(`${rel}: no exported handler recognised`);
  }

  for (const key of Object.keys(byKey)) if (!claimed.has(key)) problems.push(`endpoints.${key}: no route serves it`);
  return problems;
}

function main(): void {
  const mode = process.argv.includes('--check') ? 'check' : process.argv.includes('--write-snapshot') ? 'snapshot' : 'write';
  const doc = render();
  const current = surface(JSON.parse(doc));

  if (mode === 'snapshot') {
    fs.writeFileSync(SNAPSHOT, `${JSON.stringify(current, null, 2)}\n`);
    console.log(`Wrote ${path.relative(ROOT, SNAPSHOT)} (${Object.keys(current).length} operations)`);
    return;
  }
  if (mode === 'write') {
    fs.mkdirSync(path.dirname(OUT), { recursive: true });
    fs.writeFileSync(OUT, doc);
    console.log(`Wrote ${path.relative(ROOT, OUT)} (${Object.keys(current).length} operations)`);
    return;
  }

  const problems = checkRoutes();
  const onDisk = fs.existsSync(OUT) ? fs.readFileSync(OUT, 'utf8') : '';
  if (onDisk !== doc) problems.push(`${path.relative(ROOT, OUT)} is stale: run npx tsx scripts/generate-openapi.ts`);
  const published = fs.existsSync(SNAPSHOT) ? (JSON.parse(fs.readFileSync(SNAPSHOT, 'utf8')) as Record<string, string[]>) : {};
  for (const lost of removedFrom(published, current)) problems.push(`breaking change, removed: ${lost}`);

  if (problems.length > 0) {
    console.error(`✗ verify:api: ${problems.length} problem(s)\n`);
    for (const p of problems) console.error(`  ${p}`);
    process.exit(1);
  }
  console.log(`verify:api: clean (${Object.keys(current).length} operations, every route withApi, nothing removed)`);
}

main();
