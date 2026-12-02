/**
 * Check every content file under data/ and the files generated from them.
 *
 *   npm run content:check              # fails on any problem or stale generated file
 *   npm run content:check -- --write   # rewrites the generated files, then checks
 *
 * What it holds (lib/content/check.ts): each file against its schema; a rule
 * set's id matching its filename, unique deadline ids, `dependsOn` naming a
 * deadline of the set (with a "did you mean"), no circle of deadlines, periods
 * of 1–3650 days, a hearing's type, a reglementary deadline's legal basis, at
 * least one source and one checker; a code's unique numbers, its history
 * numbered without gaps, and the latest wording of every provision present.
 *
 * Generated from the files, and failed when stale:
 *   - public/schemas/{rule-set,code,rules-of-court}.v1.json
 *   - lib/apps/content.generated.ts (one Apps-page entry per code, the Rules
 *     of Court and the rule-set pack)
 *   - public/schemas/app-manifest.v1.json, and the field table in
 *     docs/developers/manifest.md (lib/apps/manifest-reference.ts)
 *
 * Reads files only; needs no database.
 */
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { loadContent, catalogueInput } from '@/lib/content/load';
import { renderContentCatalogue } from '@/lib/content/catalogue';
import { formatProblem } from '@/lib/content/check';
import { PUBLISHED_SCHEMAS, jsonSchemaText, type PublishedSchemaName } from '@/lib/content/schema';
import { withManifestReference } from '@/lib/apps/manifest-reference';

const MANIFEST_DOC = 'docs/developers/manifest.md';

const ROOT = process.cwd();
const write = process.argv.includes('--write');

function generated(): { path: string; text: string }[] {
  const content = loadContent(ROOT);
  const files = (Object.keys(PUBLISHED_SCHEMAS) as PublishedSchemaName[]).map((name) => ({
    path: `public/schemas/${name}.v1.json`,
    text: jsonSchemaText(name),
  }));
  files.push({ path: 'lib/apps/content.generated.ts', text: renderContentCatalogue(catalogueInput(content)) });
  const doc = readFileSync(join(ROOT, MANIFEST_DOC), 'utf8');
  const filled = withManifestReference(doc);
  if (filled === null) throw new Error(`${MANIFEST_DOC} has lost its generated-block markers`);
  files.push({ path: MANIFEST_DOC, text: filled });
  return files;
}

function main() {
  const content = loadContent(ROOT);
  const problems = content.problems.map(formatProblem);

  for (const file of generated()) {
    const abs = join(ROOT, file.path);
    const current = existsSync(abs) ? readFileSync(abs, 'utf8') : null;
    if (current === file.text) continue;
    if (write) {
      mkdirSync(join(abs, '..'), { recursive: true });
      writeFileSync(abs, file.text);
      console.log(`wrote ${file.path}`);
    } else {
      problems.push(`${file.path}: out of date with what it is generated from — run \`npm run content:check -- --write\``);
    }
  }

  console.log(
    `content: ${content.ruleSets.length} rule sets, ${content.codes.length} codes` +
      `${content.rulesOfCourt ? `, the Rules of Court (${content.rulesOfCourt.value.sections.length} sections)` : ''}`,
  );
  if (problems.length) {
    console.error(`\n${problems.length} problem${problems.length === 1 ? '' : 's'}:`);
    for (const p of problems) console.error(`  ${p}`);
    process.exit(1);
  }
  console.log('content:check passed');
}

main();
