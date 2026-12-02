// ── Agent proposal queue ─────────────────────────────────────────────
//
// The single write path for anything an agent decides on its own
// initiative. An agent never mutates firm data directly; it files a
// proposal here and a person clears it.
//
// The autonomy check lives in this function rather than in a system
// prompt. A model can be talked out of an instruction; it cannot be
// talked out of a function that refuses to insert. Nothing else inserts
// into agent_proposals: there is no authed write policy on it
// (20261206_agent_apps.sql), so neither staff nor an app reaches it
// through PostgREST.

import { getServiceDbForFirm } from '@/lib/tenancy/service-db';
import { canPropose } from './registry';
import { mayProposeKind } from './autonomy';
import { parsePayload, type DeadlineChainPayload, type Evidence, type TaskPayload } from './payloads';
import type { RunHandle } from './types';

export class AgentNotPermittedError extends Error {
  constructor(agentId: string, autonomy: string, kind?: string) {
    super(kind
      ? `Agent "${agentId}" was not approved to suggest ${kind}.`
      : `Agent "${agentId}" has autonomy "${autonomy}" and may not file proposals.`);
    this.name = 'AgentNotPermittedError';
  }
}

/**
 * The installation has filed as many suggestions as its firm allows in a
 * Manila day (`settings.agents.proposalsPerDay`, lib/firm/limits.ts).
 */
export class ProposalLimitError extends Error {
  constructor(limit?: number) {
    super(limit === undefined
      ? 'This app has filed as many suggestions as the firm allows today.'
      : `This app has filed its ${limit} suggestions for today.`);
    this.name = 'ProposalLimitError';
  }
}

/** The ceiling the trigger named in its refusal, when it named one. */
function ceilingIn(message: string): number | undefined {
  const m = /(\d+) suggestions today/.exec(message);
  return m ? Number(m[1]) : undefined;
}

/** The payload does not parse for its kind. */
export class ProposalInvalidError extends Error {
  constructor(readonly problems: { pointer: string; detail: string }[]) {
    super(`Invalid proposal: ${problems.map((p) => `${p.pointer} ${p.detail}`).join('; ')}`);
    this.name = 'ProposalInvalidError';
  }
}

export type ProposalKind = 'deadline_chain' | 'file_entry' | 'task';

/** Where the agent got the material it is proposing from. */
export interface ProposalProvenance {
  emailId?: number | null;
  emailAttachmentId?: number | null;
  fileAnalysisId?: number | null;
}

/** For an app's agent: the installation it files for, and what the app says for it. */
export interface AppOrigin {
  installationId: string;
  evidence?: Evidence[];
  /** ISO timestamp after which nobody need decide it. */
  expiresAt?: string | null;
  /** The app's own key: the same one twice files once. */
  dedupeKey?: string | null;
}

interface BaseProposal {
  matterId: string;
  /** Input channel, independent of which agent filed it (e.g. 'court_mail'). An app's is always 'app'. */
  source: string;
  confidence: number;
  reasoning?: string;
  documentName?: string;
  documentSummary?: string;
  provenance?: ProposalProvenance;
  app?: AppOrigin;
}

export interface FileEntryProposal extends BaseProposal {
  kind: 'file_entry';
}

export interface DeadlineChainProposal extends BaseProposal {
  kind: 'deadline_chain';
  ruleSetId: string;
  ruleSetName: string;
  /** YYYY-MM-DD */
  triggerDate: string;
  triggerLabel: string;
  /** Concrete computed deadlines, so a reviewer sees dates before clearing. */
  proposedItems: unknown[];
}

export interface TaskProposal extends BaseProposal {
  kind: 'task';
  payload: TaskPayload;
}

export type ProposalInput = FileEntryProposal | DeadlineChainProposal | TaskProposal;

/** The payload a person's Accept re-validates and the executor runs, by kind. */
export function proposalPayload(input: ProposalInput): Record<string, unknown> {
  if (input.kind === 'task') return { ...input.payload };
  if (input.kind === 'deadline_chain') {
    const p: DeadlineChainPayload = {
      rule_set_id: input.ruleSetId,
      trigger_date: input.triggerDate,
      ...(input.triggerLabel ? { trigger_label: input.triggerLabel } : {}),
    };
    return p;
  }
  return {};
}

/** Shape the agent_proposals row. Pure — the insert is the caller's job. */
export function buildProposalRow(
  agentId: string,
  runId: number,
  input: ProposalInput,
): Record<string, unknown> {
  const row: Record<string, unknown> = {
    kind: input.kind,
    matter_id: input.matterId,
    source: input.app ? 'app' : input.source,
    agent_id: agentId,
    agent_run_id: runId,
    confidence: input.confidence,
    reasoning: input.reasoning ?? '',
    document_name: input.documentName ?? '',
    document_summary: input.documentSummary ?? '',
    email_id: input.provenance?.emailId ?? null,
    email_attachment_id: input.provenance?.emailAttachmentId ?? null,
    file_analysis_id: input.provenance?.fileAnalysisId ?? null,
  };

  if (input.kind === 'deadline_chain') {
    row.rule_set_id = input.ruleSetId;
    row.rule_set_name = input.ruleSetName;
    row.trigger_date = input.triggerDate;
    row.trigger_label = input.triggerLabel;
    row.proposed_items = input.proposedItems;
  }
  if (input.kind === 'task' || input.app) row.payload = proposalPayload(input);

  if (input.app) {
    row.installation_id = input.app.installationId;
    row.evidence = input.app.evidence ?? [];
    row.expires_at = input.app.expiresAt ?? null;
    row.dedupe_key = input.app.dedupeKey ?? null;
  }

  return row;
}

/**
 * File a proposal for human clearance.
 *
 * Refuses (throws) unless the agent's effective tier is `propose`, and, for an
 * app's agent, unless it files for the installation its tier was read for and
 * a kind its approved manifest lets it suggest. A task's or an app's payload
 * is parsed again here whoever built it.
 *
 * Returns the proposal's id. `duplicate` is true when it collided with one
 * already filed — the same app dedupe key, or the same pending deadline
 * trigger from the same filer — and the id is that one's: re-detection is a
 * no-op, not an error. Null only when a collision's original could not be found.
 */
export async function fileProposal(
  run: RunHandle,
  input: ProposalInput,
): Promise<{ id: number; duplicate: boolean } | null> {
  if (!canPropose(run.agent)) {
    throw new AgentNotPermittedError(run.agent.id, run.agent.autonomy);
  }
  if (input.app && run.agent.installationId !== input.app.installationId) {
    throw new AgentNotPermittedError(run.agent.id, 'another installation');
  }
  if (!mayProposeKind(run.agent, input.kind)) {
    throw new AgentNotPermittedError(run.agent.id, run.agent.autonomy, input.kind);
  }
  if (input.kind === 'task' || input.app) {
    const check = parsePayload(input.kind, proposalPayload(input));
    if (!check.ok) throw new ProposalInvalidError(check.problems);
  }

  const db = getServiceDbForFirm(run.firmId);
  const existing = async (): Promise<number | null> => {
    if (input.app?.dedupeKey) {
      const { data } = await db.from('agent_proposals').select('id')
        .eq('installation_id', input.app.installationId).eq('dedupe_key', input.app.dedupeKey).maybeSingle();
      if (data) return data.id as number;
    }
    if (input.kind === 'deadline_chain') {
      const pending = db.from('agent_proposals').select('id')
        .eq('kind', 'deadline_chain').eq('status', 'pending').eq('matter_id', input.matterId)
        .eq('rule_set_id', input.ruleSetId).eq('trigger_date', input.triggerDate);
      const { data } = await (input.app
        ? pending.eq('installation_id', input.app.installationId)
        : pending.is('installation_id', null)).maybeSingle();
      if (data) return data.id as number;
    }
    return null;
  };

  if (input.app?.dedupeKey) {
    const seen = await existing();
    if (seen !== null) return { id: seen, duplicate: true };
  }

  const row = buildProposalRow(run.agent.id, run.runId, input);
  const { data, error } = await db
    .from('agent_proposals')
    .insert(row)
    .select('id')
    .single();

  if (error) {
    if (error.code === 'PT429') throw new ProposalLimitError(ceilingIn(error.message));
    if (error.code === '23505') {
      const seen = await existing();
      return seen === null ? null : { id: seen, duplicate: true };
    }
    throw new Error(`[agent:${run.agent.id}] proposal insert failed: ${error.message}`);
  }

  return { id: data.id as number, duplicate: false };
}
