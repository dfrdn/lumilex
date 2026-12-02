import * as fs from 'fs';
import * as path from 'path';
import { ADOPTED, CORE_DIR, V1_DIR, checkBoundary, type BoundaryHit } from '../lib/core/boundary';

/**
 * CI check for the core-module boundary (`npm run verify:core-boundary`):
 * an app that adopted lib/core reaches its records only through it, /api/v1
 * handlers are adapters onto it, and lib/core never builds a client or reaches
 * past Storage with the service role. The rules and their negative controls
 * are in lib/core/boundary.ts; this is the IO around them.
 *
 * An adopted path that no longer exists fails too: a rename must carry the
 * app's adoption with it rather than quietly ending it.
 *
 * Exits 1 on any breach. Run:
 *   npx tsx scripts/audit-core-boundary.ts
 */

const ROOT = path.resolve(__dirname, '..');

function* walk(dir: string): Generator<string> {
  if (fs.statSync(dir).isFile()) {
    if (/\.tsx?$/.test(dir)) yield dir;
    return;
  }
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) yield* walk(p);
    else if (/\.tsx?$/.test(entry.name)) yield p;
  }
}

function main(): void {
  const problems: string[] = [];
  const roots = new Set<string>([CORE_DIR, V1_DIR]);
  for (const app of ADOPTED) {
    for (const p of app.paths) {
      if (!fs.existsSync(path.join(ROOT, p))) problems.push(`${app.app}: adopted path ${p} does not exist`);
      else roots.add(p);
    }
  }

  let scanned = 0;
  const seen = new Set<string>();
  const hits: (BoundaryHit & { file: string })[] = [];
  for (const root of roots) {
    const abs = path.join(ROOT, root);
    if (!fs.existsSync(abs)) {
      problems.push(`${root} does not exist`);
      continue;
    }
    for (const file of walk(abs)) {
      const rel = path.relative(ROOT, file).split(path.sep).join('/');
      if (seen.has(rel) || /\.test\.tsx?$/.test(rel)) continue;
      seen.add(rel);
      scanned++;
      for (const hit of checkBoundary(rel, fs.readFileSync(file, 'utf-8'))) hits.push({ ...hit, file: rel });
    }
  }

  for (const h of hits) problems.push(`${h.file}:${h.line} [${h.rule}] ${h.detail}`);
  if (problems.length > 0) {
    console.error(`verify:core-boundary: ${problems.length} problem(s)\n`);
    for (const p of problems) console.error(`  ${p}`);
    process.exit(1);
  }
  console.log(`verify:core-boundary: clean (${scanned} files; adopted: ${ADOPTED.map((a) => a.app).join(', ')})`);
}

main();
