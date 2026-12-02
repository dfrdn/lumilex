import { z } from 'zod';
import { taskCreateSchema } from '@/lib/api/v1/dto/tasks';
import { isCalendarDay } from '@/lib/dates';

/*
 * What a suggestion asks to create, by kind (docs/rfcs/0001-implementation-spec.md,
 * I3). Pure and client-safe. A task's payload is lib/core's own task schema
 * (the one /api/v1/tasks takes) less the matter, which the suggestion names
 * once for every kind; a deadline chain's is the rule set and trigger day that
 * POST /api/deadlines takes. The same schema parses at filing, again when a
 * person accepts (with their edits), and the result is what the executor runs:
 * nothing an app wrote is used unparsed.
 */

export const SUGGESTION_KINDS = ['task', 'deadline_chain'] as const;
export type SuggestionKind = (typeof SUGGESTION_KINDS)[number];

const day = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/, 'YYYY-MM-DD')
  .refine(isCalendarDay, 'not a calendar day');

export const taskPayloadSchema = taskCreateSchema.pick({ name: true, due_date: true, assignee_ids: true }).strict();
export type TaskPayload = z.infer<typeof taskPayloadSchema>;

export const deadlineChainPayloadSchema = z.object({
  rule_set_id: z.string().min(1).max(200),
  trigger_date: day,
  trigger_label: z.string().trim().max(200).optional(),
}).strict();
export type DeadlineChainPayload = z.infer<typeof deadlineChainPayloadSchema>;

export const PAYLOAD_SCHEMAS = {
  task: taskPayloadSchema,
  deadline_chain: deadlineChainPayloadSchema,
} as const;

export type SuggestionPayload =
  | { kind: 'task'; payload: TaskPayload }
  | { kind: 'deadline_chain'; payload: DeadlineChainPayload };

export type PayloadCheck =
  | { ok: true; value: SuggestionPayload }
  | { ok: false; problems: { pointer: string; detail: string }[] };

/** Parse a stored or submitted payload for its kind. A kind no app may suggest is refused. */
export function parsePayload(kind: string, payload: unknown): PayloadCheck {
  if (kind !== 'task' && kind !== 'deadline_chain') {
    return { ok: false, problems: [{ pointer: '/kind', detail: `${kind} is not something an app may suggest` }] };
  }
  const parsed = PAYLOAD_SCHEMAS[kind].safeParse(payload);
  if (!parsed.success) {
    return {
      ok: false,
      problems: parsed.error.issues.map((i) => ({ pointer: `/payload/${i.path.map(String).join('/')}`.replace(/\/$/, ''), detail: i.message })),
    };
  }
  return { ok: true, value: { kind, payload: parsed.data } as SuggestionPayload };
}

/**
 * A person's edits on accept, over what the app proposed. Only the payload's own
 * fields: the matter, the kind and the agent are never edited, so "Edit and
 * accept" changes what is created, never where.
 */
export function withEdits(kind: string, proposed: unknown, edits: unknown): PayloadCheck {
  const base = proposed && typeof proposed === 'object' ? (proposed as Record<string, unknown>) : {};
  if (edits === undefined || edits === null) return parsePayload(kind, base);
  if (typeof edits !== 'object' || Array.isArray(edits)) {
    return { ok: false, problems: [{ pointer: '/edits', detail: 'edits are an object of the suggestion’s own fields' }] };
  }
  return parsePayload(kind, { ...base, ...(edits as Record<string, unknown>) });
}

// ── What the app says for it ──────────────────────────────────────────

export const evidenceSchema = z.object({
  label: z.string().trim().min(1).max(200),
  url: z.string().max(2000).regex(/^https:\/\/[^\s]+$/, 'an https:// address').optional(),
}).strict();
export type Evidence = z.infer<typeof evidenceSchema>;

/** Stored evidence, read defensively: only well-formed items survive, as text and https links. */
export function readEvidence(value: unknown): Evidence[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((v) => {
    const parsed = evidenceSchema.safeParse(v);
    return parsed.success ? [parsed.data] : [];
  });
}
