/**
 * Draft a rule set file from a "New rule set" issue's body, for a maintainer.
 *
 *   gh issue view 123 --json body -q .body > /tmp/issue.md
 *   npx tsx scripts/content-from-issue.ts /tmp/issue.md > data/rule-sets/<id>.json
 *
 * The draft is a starting point, not a contribution: anything the issue left
 * unclear is written "TODO: …", and the maintainer settles it against the
 * signed copy or official edition the issue names, adds the contributor, runs
 * `npm run content:check` and `npm run content:preview`, and commits by hand.
 * Nothing parses issues into commits automatically, by design
 * (docs/contributing-content.md).
 */
import { readFileSync } from 'node:fs';
import { draftRuleSetFromIssue } from '@/lib/content/from-issue';

const path = process.argv[2];
if (!path) {
  console.error('Usage: npx tsx scripts/content-from-issue.ts <issue-body.md>');
  process.exit(1);
}
process.stdout.write(`${JSON.stringify(draftRuleSetFromIssue(readFileSync(path, 'utf8')), null, 2)}\n`);
