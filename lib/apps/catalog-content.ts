import { ListChecks } from 'lucide-react';
import { checkRuleSetFile, type ContentProblem } from '@/lib/content/check';
import type { RuleSetFile } from '@/lib/content/schema';
import type { AppManifest } from './manifest';
import type { ConsentDocument } from './consent';
import type { AppChangeInput } from './install-rule';
import type { CatalogContentEntry, CatalogPublisher } from './catalog';

/*
 * A content pack from a catalog (docs/rfcs/0001-implementation-spec.md, J3):
 * deadline rule sets a publisher maintains, added to one firm's own rule sets
 * after a partner reads who made them and who checked them against what. Pure:
 * the fetch, the import and the install live in catalog-install.ts.
 *
 * A pack is a JSON array of lumilex.rule-set/1 files (one object is read as a
 * pack of one), each held to the same checks `npm run content:check` holds
 * the sets in data/ to.
 */

export const MAX_PACK_SETS = 50;

export type PackParse =
  | { ok: true; sets: RuleSetFile[] }
  | { ok: false; problems: ContentProblem[] };

export function parseContentPack(raw: unknown): PackParse {
  const items = Array.isArray(raw) ? raw : [raw];
  if (items.length === 0) return { ok: false, problems: [{ file: 'pack', pointer: '', message: 'has no rule sets' }] };
  if (items.length > MAX_PACK_SETS) {
    return { ok: false, problems: [{ file: 'pack', pointer: '', message: `has more than ${MAX_PACK_SETS} rule sets` }] };
  }
  const sets: RuleSetFile[] = [];
  const problems: ContentProblem[] = [];
  const ids = new Set<string>();
  items.forEach((item, i) => {
    const id = item && typeof item === 'object' && typeof (item as { id?: unknown }).id === 'string' ? (item as { id: string }).id : `set-${i}`;
    const checked = checkRuleSetFile(`${id}.json`, item);
    problems.push(...checked.problems);
    if (checked.value) {
      if (ids.has(checked.value.id)) problems.push({ file: `${id}.json`, pointer: '/id', message: 'is in the pack twice' });
      ids.add(checked.value.id);
      sets.push(checked.value);
    }
  });
  return problems.length > 0 ? { ok: false, problems } : { ok: true, sets };
}

function listOf(words: string[]): string {
  if (words.length <= 1) return words[0] ?? '';
  return `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`;
}

/** The one-line summary of a pack, as the consent screen and the audit log say it. */
export function contentPackSummary(sets: readonly RuleSetFile[], publisherName: string): string {
  const checkers = [...new Set(sets.flatMap((s) => s.checkedBy.map((c) => c.name)))];
  const against = [...new Set(sets.flatMap((s) => s.checkedBy.map((c) => c.against)))];
  const instruments = [...new Set(sets.flatMap((s) => s.sources.map((src) => src.instrument)))];
  const n = sets.length;
  const what = `Adds ${n} deadline rule set${n === 1 ? '' : 's'} from ${publisherName}`;
  if (checkers.length === 0) return `${what}. Nobody has recorded checking ${n === 1 ? 'it' : 'them'} against a source.`;
  return `${what}, checked by ${listOf(checkers)} against the ${listOf(against)} of ${listOf(instruments)}.`;
}

/** The registry entry a pack is decided and shown as. */
export function contentPackApp(entry: CatalogContentEntry): AppManifest {
  return {
    id: entry.id,
    name: entry.name,
    kind: 'content',
    category: 'library',
    icon: ListChecks,
    description: entry.summary,
    pages: [],
    uses: ['calendar'],
    sendsOut: [],
    removable: true,
  };
}

/**
 * What a partner reads before adding a pack: who made it, what it adds, which
 * of the firm's sets it would update, and that nothing leaves the firm.
 * `updates` is the ids import_rule_set's dry run answered `updated` for: sets
 * this publisher already gave the firm.
 */
export function contentPackDocument(
  entry: CatalogContentEntry,
  publisher: CatalogPublisher | null,
  sets: readonly RuleSetFile[],
  sha256: string,
  updates: readonly string[] = [],
): ConsentDocument {
  const publisherName = publisher?.name ?? entry.publisher;
  return {
    apps: [{ id: entry.id, name: entry.name, publisher: publisher?.verified_domain ?? publisherName }],
    uses: ['calendar'],
    scopes: [],
    disclosures: [],
    hosts: { redirect: [], webhook: [], panel: [] },
    notes: [
      contentPackSummary(sets, publisherName),
      `The sets: ${sets.map((s) => s.name).join('; ')}.`,
      'They become your firm’s rule sets for deadline chains.',
      updates.length > 0
        ? `It updates sets this publisher already gave your firm: ${updates.join(', ')}. A set your firm made, or another publisher’s, is never replaced.`
        : 'A set your firm made, or another publisher’s, is never replaced.',
      `Pack digest sha256:${sha256}.`,
    ],
  };
}

/** `decideAppChange`'s `app` input for a pack: no switch, nothing it needs, removable. */
export function contentPackRule(entry: CatalogContentEntry, blocked: boolean): AppChangeInput['app'] {
  return {
    id: entry.id,
    kind: 'content',
    removable: true,
    entitled: true,
    blocked,
    requiresMissing: [],
    installedDependents: [],
    holders: 0,
  };
}
