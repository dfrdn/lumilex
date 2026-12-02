/**
 * Philippine court rules: the deadline rule sets that make deadline chains.
 *
 * Each RuleSet names a triggering event and the deadlines that run from it,
 * each of which becomes a deliverable (a filing) or a hearing on the matter.
 *
 * The sets Lumilex carries are content, in data/rule-sets/<id>.json, imported
 * into each firm with `npm run content:import` (source 'content', read-only).
 * A firm adds its own, or copies a content set to change it (source 'firm').
 * Both live in the firm's own `rule_sets` / `rule_deadlines` rows; there is no
 * fallback in code, so a firm with none has not had them imported yet.
 */
import type { SupabaseClient } from '@supabase/supabase-js';

export interface RuleDeadline {
  id: string;
  label: string;
  legalBasis: string;
  daysFromTrigger: number;
  calendarType: 'calendar' | 'business';
  dependsOn?: string;
  entityType: 'deliverable' | 'hearing';
  hearingType?: string;
  isReglementary: boolean;
  notes?: string;
}

export interface RuleSet {
  id: string;
  name: string;
  triggerEventLabel: string;
  applicableMatterTypes: string[];
  deadlines: RuleDeadline[];
  /** 'content': from data/rule-sets, the same in every firm. 'firm': the firm's own. */
  source?: 'content' | 'firm';
}

/* eslint-disable @typescript-eslint/no-explicit-any */
function mapDbRuleSet(row: any): RuleSet {
  return {
    id: row.id,
    name: row.name,
    triggerEventLabel: row.trigger_event_label,
    applicableMatterTypes: row.applicable_matter_types ?? [],
    source: row.source,
    deadlines: (row.rule_deadlines ?? [])
      .sort((a: any, b: any) => (a.sort_order ?? 0) - (b.sort_order ?? 0))
      .map((d: any): RuleDeadline => ({
        id: d.id,
        label: d.label,
        legalBasis: d.legal_basis ?? '',
        daysFromTrigger: d.days_from_trigger,
        calendarType: d.calendar_type,
        dependsOn: d.depends_on ?? undefined,
        entityType: d.entity_type,
        hearingType: d.hearing_type ?? undefined,
        isReglementary: d.is_reglementary ?? false,
        notes: d.notes ?? undefined,
      })),
  };
}
/* eslint-enable @typescript-eslint/no-explicit-any */

const SELECT = 'id, name, trigger_event_label, applicable_matter_types, source, rule_deadlines(*)';

/**
 * A firm's rule sets. The caller picks the client: the authed client keeps
 * RLS as the gate; the firm filter is stated as well, so a scoped service
 * client reads the same rows.
 */
export async function fetchAllRuleSets(db: SupabaseClient, firmId: string): Promise<RuleSet[]> {
  const { data, error } = await db.from('rule_sets').select(SELECT).eq('firm_id', firmId).order('name');
  if (error) throw new Error(`rule sets: ${error.message}`);
  return (data ?? []).map(mapDbRuleSet);
}

export async function fetchRuleSetsForMatterType(db: SupabaseClient, firmId: string, matterType: string): Promise<RuleSet[]> {
  const all = await fetchAllRuleSets(db, firmId);
  return all.filter((rs) =>
    rs.applicableMatterTypes.some((t) => matterType.toLowerCase().includes(t.toLowerCase())),
  );
}

export async function fetchRuleSetById(db: SupabaseClient, firmId: string, id: string): Promise<RuleSet | undefined> {
  const { data, error } = await db.from('rule_sets').select(SELECT).eq('firm_id', firmId).eq('id', id).maybeSingle();
  if (error) throw new Error(`rule set ${id}: ${error.message}`);
  return data ? mapDbRuleSet(data) : undefined;
}
