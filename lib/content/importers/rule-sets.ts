import type { SupabaseClient } from '@supabase/supabase-js';
import type { RuleSetFile } from '@/lib/content/schema';
import { emptyReport, type ImportOptions, type ImportReport } from './report';

/*
 * Rule sets into one firm, through import_rule_set()
 * (20261130_rule_sets_per_firm.sql), the one writer of content rule sets:
 * data/rule-sets/*.json with no publisher (`npm run content:import`), and a
 * catalog's content pack with its publisher named (lib/apps/catalog-install.ts).
 * A firm's own set of the same id is never touched, nor one another publisher
 * brought (20261208_app_catalogs.sql). A set from the same source that the
 * files no longer carry is reported and left in place: deadline chains name
 * it. A dry run asks the same function with p_dry_run, so it predicts by the
 * same hash the import decides by.
 */

export type RuleSetAnswer = 'created' | 'updated' | 'unchanged' | 'refused_firm_owned' | 'refused_other_publisher';

export interface RuleSetImportReport extends ImportReport {
  /** What import_rule_set answered for each file, in order. */
  answers: { id: string; answer: RuleSetAnswer }[];
}

const ANSWERS = new Set<string>(['created', 'updated', 'unchanged', 'refused_firm_owned', 'refused_other_publisher']);

export async function importRuleSets(
  db: SupabaseClient,
  firmId: string,
  files: readonly RuleSetFile[],
  opts: ImportOptions & {
    /** Every rule set id in data/, when `files` is narrowed to some of them. */
    knownIds?: readonly string[];
    /** Who the sets come from: null for data/, a catalog publisher's owner for a content pack. */
    publisher?: string | null;
  },
): Promise<RuleSetImportReport> {
  const report: RuleSetImportReport = { ...emptyReport('Rule sets'), answers: [] };
  const publisher = opts.publisher ?? null;

  for (const file of files) {
    const { data, error } = await db.rpc('import_rule_set', {
      p_firm_id: firmId,
      p_set: { ...file, $schema: undefined, publisher },
      p_dry_run: opts.dryRun,
    });
    if (error) throw new Error(`rule set ${file.id}: ${error.message}`);
    const answer = String(data);
    if (!ANSWERS.has(answer)) throw new Error(`rule set ${file.id}: unexpected answer ${answer}`);
    report.answers.push({ id: file.id, answer: answer as RuleSetAnswer });
    switch (answer as RuleSetAnswer) {
      case 'created': report.created++; break;
      case 'updated': report.updated++; break;
      case 'unchanged': report.unchanged++; break;
      case 'refused_firm_owned': report.refused.push(`${file.id}: the firm has its own set with this id`); break;
      case 'refused_other_publisher': report.refused.push(`${file.id}: the firm has this id from another publisher`); break;
    }
  }

  const ids = new Set(opts.knownIds ?? files.map((f) => f.id));
  let query = db.from('rule_sets').select('id').eq('firm_id', firmId).eq('source', 'content');
  query = publisher === null ? query.is('publisher', null) : query.eq('publisher', publisher);
  const { data: content, error } = await query.order('id');
  if (error) throw new Error(`rule sets: ${error.message}`);
  for (const { id } of (content ?? []) as { id: string }[]) {
    if (!ids.has(id)) report.leftAlone.push(id);
  }
  return report;
}

/** The ids import_rule_set refused, from a report. */
export function refusedRuleSetIds(report: RuleSetImportReport): string[] {
  return report.answers.filter((a) => a.answer === 'refused_firm_owned' || a.answer === 'refused_other_publisher').map((a) => a.id);
}
