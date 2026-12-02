import { z } from 'zod';
import { deadlineChainPayloadSchema, evidenceSchema, taskPayloadSchema } from '@/lib/agents/payloads';
import { DISMISS_REASONS } from '@/lib/agents/dismissal';
import { timestamp, type Row } from './common';

/*
 * A suggestion an app's agent files (docs/rfcs/0001-implementation-spec.md,
 * I4). What comes back is what the app itself sent and what became of it:
 * never who decided, never the matter's name or anything else it did not
 * already know. `payload` is the one the app filed, never a person's edits.
 */

export const PROPOSAL_COLUMNS =
  'id, kind, status, agent_id, matter_id, payload, dedupe_key, expires_at, created_at, updated_at, decided_at, dismiss_reason, created_task_id, chain_id';

export const PROPOSAL_STATUSES = ['pending', 'confirmed', 'dismissed'] as const;

const common = {
  agent: z.string().min(1).max(40).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'the key of one of the app’s agents, as its manifest names it'),
  matter_id: z.string().min(1).max(200),
  reasoning: z.string().trim().max(2000).optional(),
  confidence: z.number().min(0).max(1).optional(),
  evidence: z.array(evidenceSchema).max(10).optional(),
  expires_at: z.string().datetime({ offset: true }).optional()
    .describe('When it stops being worth deciding. Lumilex hides it after this.'),
  dedupe_key: z.string().min(1).max(200).optional()
    .describe('Your own key for what this is about: the same key again files nothing new and returns the first.'),
};

export const proposalCreateSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('task'), payload: taskPayloadSchema, ...common }).strict(),
  z.object({ kind: z.literal('deadline_chain'), payload: deadlineChainPayloadSchema, ...common }).strict(),
]);
export type ProposalCreate = z.infer<typeof proposalCreateSchema>;

export const proposalSchema = z.object({
  object: z.literal('proposal'),
  id: z.string(),
  kind: z.enum(['task', 'deadline_chain']),
  status: z.enum(PROPOSAL_STATUSES),
  /** Still pending, past its `expires_at` (or its app was removed): nobody will decide it. */
  is_expired: z.boolean(),
  agent: z.string(),
  matter_id: z.string(),
  payload: z.record(z.string(), z.unknown()),
  dedupe_key: z.string().nullable(),
  expires_at: timestamp.nullable(),
  created_at: timestamp,
  /** Moves when it is decided or lapses: list with `updated_since` to find what changed. */
  updated_at: timestamp,
  decided_at: timestamp.nullable(),
  dismiss_reason: z.enum(DISMISS_REASONS).nullable(),
  /** What accepting it made, once it is confirmed. */
  created: z.object({ type: z.enum(['task', 'deadline_chain']), id: z.string() }).nullable(),
  /** True when this call filed nothing because the same dedupe key already had. */
  deduplicated: z.boolean().optional(),
});
export type ProposalDto = z.infer<typeof proposalSchema>;

export function toProposal(r: Row, now = Date.now()): ProposalDto {
  const status = (PROPOSAL_STATUSES as readonly string[]).includes(r.status as string) ? (r.status as ProposalDto['status']) : 'pending';
  const expiresAt = (r.expires_at as string | null) ?? null;
  const agentId = String(r.agent_id ?? '');
  const reason = r.dismiss_reason as string | null;
  const createdTask = (r.created_task_id as string | null) ?? null;
  const chain = r.chain_id === null || r.chain_id === undefined ? null : String(r.chain_id);
  return {
    object: 'proposal',
    id: String(r.id),
    kind: r.kind === 'deadline_chain' ? 'deadline_chain' : 'task',
    status,
    is_expired: status === 'pending' && !!expiresAt && new Date(expiresAt).getTime() <= now,
    agent: agentId.slice(agentId.lastIndexOf(':') + 1),
    matter_id: String(r.matter_id ?? ''),
    payload: r.payload && typeof r.payload === 'object' && !Array.isArray(r.payload) ? (r.payload as Record<string, unknown>) : {},
    dedupe_key: (r.dedupe_key as string | null) ?? null,
    expires_at: expiresAt,
    created_at: String(r.created_at ?? ''),
    updated_at: String(r.updated_at ?? r.created_at ?? ''),
    // A claim in progress is not a decision: decided_at counts once the status moved.
    decided_at: status === 'pending' ? null : ((r.decided_at as string | null) ?? null),
    dismiss_reason: (DISMISS_REASONS as readonly string[]).includes(reason ?? '') ? (reason as ProposalDto['dismiss_reason']) : null,
    created: status !== 'confirmed'
      ? null
      : createdTask ? { type: 'task', id: createdTask } : chain ? { type: 'deadline_chain', id: chain } : null,
  };
}
