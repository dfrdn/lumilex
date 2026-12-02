import * as fs from 'fs';
import * as path from 'path';
import { OUTBOUND_CONNECTS, OUTBOUND_CRON_PREFIX, OUTBOUND_DIRS, OUTBOUND_EXEMPT, outboundFindings } from '../lib/apps/outbound-audit';

/**
 * `npm run verify:outbound`: nothing under lib/apps, lib/events,
 * lib/webhooks, lib/oauth or an app-* cron opens a connection except through
 * safeFetch (lib/apps/outbound-url.ts), which resolves the name, refuses a
 * private address and pins the connection to the vetted one. The rule is
 * lib/apps/outbound-audit.ts; this is the IO around it.
 *
 * Usage: npx tsx scripts/audit-outbound.ts
 */

const ROOT = path.resolve(__dirname, '..');

function* files(dir: string): Generator<string> {
  const abs = path.join(ROOT, dir);
  if (!fs.existsSync(abs)) return;
  for (const entry of fs.readdirSync(abs, { withFileTypes: true })) {
    const rel = path.join(dir, entry.name);
    if (entry.isDirectory()) yield* files(rel);
    else if (/\.(ts|tsx|mjs|js)$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) yield rel;
  }
}

function main() {
  const dirs = [...OUTBOUND_DIRS];
  const cron = path.join(ROOT, 'app/api/cron');
  if (fs.existsSync(cron)) {
    for (const d of fs.readdirSync(cron, { withFileTypes: true })) {
      if (d.isDirectory() && d.name.startsWith(OUTBOUND_CRON_PREFIX)) dirs.push(`app/api/cron/${d.name}`);
    }
  }
  const problems: string[] = [];
  let scanned = 0;
  for (const dir of dirs) {
    for (const rel of files(dir)) {
      if (OUTBOUND_EXEMPT.includes(rel)) continue;
      scanned++;
      for (const f of outboundFindings(fs.readFileSync(path.join(ROOT, rel), 'utf8'))) {
        problems.push(`${rel}:${f.line}: ${f.what} — send through safeFetch (lib/apps/outbound-url.ts)`);
      }
    }
  }
  if (problems.length > 0) {
    console.error(`verify:outbound: ${problems.length} connection(s) outside safeFetch:\n  ${problems.join('\n  ')}`);
    process.exit(1);
  }
  console.log(`verify:outbound: clean (${scanned} files under ${dirs.join(', ')}; only ${OUTBOUND_CONNECTS} connects)`);
}

main();
