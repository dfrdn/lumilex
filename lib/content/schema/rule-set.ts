import { z } from 'zod';
import { httpsUrl, isoDate, plain } from './common';

/*
 * data/rule-sets/<id>.json: one deadline rule set, the periods that run from
 * a triggering event under the rules of procedure. The deadline fields are
 * named exactly as `RuleDeadline` (lib/legal/court-rules.ts), so a file maps
 * to the type with no translation.
 */

export const RULE_SET_FORMAT = 'lumilex.rule-set/1' as const;

/** The marker on a set moved from the old built-in constants and not yet checked. */
export const CARRIED_OVER_FROM = 'RULE_SETS constants' as const;

/** The sets moved from those constants: the only ones that may carry the marker. */
export const CARRIED_OVER_IDS: readonly string[] = [
  'labor_decision', 'labor_nlrc_resolution', 'labor_summons',
  'litigation_adverse_judgment', 'litigation_certiorari', 'litigation_mr', 'litigation_service_regular', 'litigation_service_summary',
  'tax_adverse_decision', 'tax_assessment', 'tax_cta_petition',
];

const ruleId = z.string().regex(/^[a-z0-9_]+$/, { message: 'may use only lowercase letters, digits and _' }).max(80);

export const ruleDeadlineSchema = z
  .object({
    id: ruleId,
    label: plain(200),
    legalBasis: plain(300),
    daysFromTrigger: z.number().int(),
    calendarType: z.enum(['calendar', 'business']),
    dependsOn: ruleId.optional(),
    entityType: z.enum(['deliverable', 'hearing']),
    hearingType: plain(80).optional(),
    isReglementary: z.boolean(),
    notes: plain(1000).optional(),
  })
  .strict();

export const ruleSetFileSchema = z
  .object({
    $schema: z.string().max(200).optional(),
    format: z.literal(RULE_SET_FORMAT),
    id: ruleId,
    /** Bumped on every change to the set: '1', '2'. */
    version: z.string().regex(/^[0-9]+(\.[0-9]+)*$/, { message: 'must be a number like 1 or 2.1' }).max(20),
    name: plain(200),
    triggerEventLabel: plain(200),
    applicableMatterTypes: z.array(plain(60)).min(1).max(20),
    sources: z
      .array(z.object({ instrument: plain(200), title: plain(300), url: httpsUrl.optional() }).strict())
      .max(20),
    contributors: z
      .array(
        z.object({
          name: plain(120),
          github: z.string().regex(/^[A-Za-z0-9-]{1,39}$/, { message: 'is not a GitHub username' }).optional(),
        }).strict(),
      )
      .max(50),
    checkedBy: z
      .array(z.object({ name: plain(120), on: isoDate, against: z.enum(['signed copy', 'official edition']) }).strict())
      .max(20),
    /**
     * Set only on the sets moved from the old built-in constants, which nobody
     * has yet checked against a source: their `checkedBy` stays empty until
     * someone does, and then this goes.
     */
    carriedOverFrom: z.literal(CARRIED_OVER_FROM).optional(),
    deadlines: z.array(ruleDeadlineSchema).min(1).max(50),
  })
  .strict();

export type RuleSetFile = z.infer<typeof ruleSetFileSchema>;
