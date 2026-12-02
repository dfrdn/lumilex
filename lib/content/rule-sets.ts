import type { RuleDeadline, RuleSet } from '@/lib/legal/court-rules';
import type { RuleSetFile } from './schema/rule-set';

/** A rule set file as the type the deadline machinery reads. Field names are the same; nothing is renamed. */
export function toRuleSet(file: RuleSetFile): RuleSet {
  return {
    id: file.id,
    name: file.name,
    triggerEventLabel: file.triggerEventLabel,
    applicableMatterTypes: [...file.applicableMatterTypes],
    deadlines: file.deadlines.map((d): RuleDeadline => {
      const out: RuleDeadline = {
        id: d.id,
        label: d.label,
        legalBasis: d.legalBasis,
        daysFromTrigger: d.daysFromTrigger,
        calendarType: d.calendarType,
        entityType: d.entityType,
        isReglementary: d.isReglementary,
      };
      if (d.dependsOn !== undefined) out.dependsOn = d.dependsOn;
      if (d.hearingType !== undefined) out.hearingType = d.hearingType;
      if (d.notes !== undefined) out.notes = d.notes;
      return out;
    }),
  };
}
