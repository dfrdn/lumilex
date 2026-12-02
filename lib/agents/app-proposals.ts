import type { ApiContext } from '@/lib/api/v1/with-api';
import { ApiProblem } from '@/lib/api/v1/problem';
import type { Page, PageRequest } from '@/lib/api/v1/paging';
import { PROPOSAL_COLUMNS, toProposal, type ProposalCreate, type ProposalDto } from '@/lib/api/v1/dto/proposals';
import { listPage } from '@/lib/core/queries';
import { getServiceDbForFirm } from '@/lib/tenancy/service-db';
import { logAgentAudit } from '@/lib/audit';
import { fetchRuleSetById } from '@/lib/legal/court-rules';
import { calculateDeadlinesFromRuleSet } from '@/lib/legal/date-calculator';
import { manilaDayStart, manilaToday } from '@/lib/dates';
import { getFirmConfig } from '@/lib/firm/config';
import { appAgentId, mayProposeKind } from './autonomy';
import { canPropose, getAgent } from './registry';
import { AgentDisabledError, withAgentRun } from './run';
import {
  AgentNotPermittedError, fileProposal, ProposalInvalidError, ProposalLimitError, type ProposalInput,
} from './proposals';

/*
 * POST and GET /api/v1/proposals (docs/rfcs/0001-implementation-spec.md, I4):
 * an app's agent filing a suggestion, and the app reading back what became of
 * its own. In order, a filing must be:
 *
 *   1. from the app's own account: a person's delegate or a panel's token
 *      never files (`agent_not_permitted`);
 *   2. by an agent the app's approved manifest declares, which the firm lets
 *      suggest — the lower of the platform's and the firm's answer
 *      (lib/agents/registry.ts) — and of a kind that manifest says it
 *      suggests: otherwise 403 `agent_not_permitted`;
 *   3. about a matter the app's account can read, through its own client:
 *      otherwise `not_found`, the same answer as for a matter that does not
 *      exist, so the endpoint cannot be used to probe ids;
 *   4. new: the same `dedupe_key` returns the first, filing nothing;
 *   5. within the firm's daily ceiling for the installation
 *      (`settings.agents.proposalsPerDay`, 200 unless an operator set
 *      another; `rate_limited`), held in the insert's own transaction by a
 *      trigger that reads the same setting, and checked here first so a
 *      refused filing opens no run.
 *
 * Then one run under withAgentRun (trigger `api`), one fileProposal, and one
 * audit row as the agent, on behalf of nobody.
 */

const now = () => Date.now();

async function existingByKey(ctx: ApiContext, key: string): Promise<ProposalDto | null> {
  const { data, error } = await getServiceDbForFirm(ctx.firmId)
    .from('agent_proposals')
    .select(PROPOSAL_COLUMNS)
    .eq('installation_id', ctx.app.installationId)
    .eq('dedupe_key', key)
    .maybeSingle();
  if (error) throw new Error(`agent_proposals read failed: ${error.message}`);
  return data ? toProposal(data as unknown as Record<string, unknown>, now()) : null;
}

async function readBack(ctx: ApiContext, id: number): Promise<ProposalDto> {
  const { data, error } = await getServiceDbForFirm(ctx.firmId)
    .from('agent_proposals').select(PROPOSAL_COLUMNS).eq('id', id).eq('installation_id', ctx.app.installationId).single();
  if (error) throw new Error(`agent_proposals read failed: ${error.message}`);
  return toProposal(data as unknown as Record<string, unknown>, now());
}

async function filedToday(ctx: ApiContext): Promise<number> {
  const { count, error } = await getServiceDbForFirm(ctx.firmId)
    .from('agent_proposals')
    .select('id', { count: 'exact', head: true })
    .eq('installation_id', ctx.app.installationId)
    .gte('created_at', manilaDayStart(manilaToday()));
  if (error) throw new Error(`agent_proposals count failed: ${error.message}`);
  return count ?? 0;
}

export interface FiledProposal {
  status: 200 | 201;
  body: ProposalDto;
}

export async function fileAppProposal(ctx: ApiContext, body: ProposalCreate): Promise<FiledProposal> {
  if (ctx.principal.kind !== 'service') {
    throw new ApiProblem('agent_not_permitted', { detail: 'Suggestions are filed by the app’s own account, not as a person.' });
  }
  const agentId = appAgentId(ctx.app.id, body.agent);
  const scope = { firmId: ctx.firmId, installationId: ctx.app.installationId };
  const agent = await getAgent(agentId, scope);
  if (!agent || !canPropose(agent)) {
    throw new ApiProblem('agent_not_permitted', {
      detail: agent ? `The firm has set ${agent.name} to ${agent.autonomy === 'read_only' ? 'paused' : 'off'}.` : 'The app’s approved manifest declares no such agent.',
    });
  }
  if (!mayProposeKind(agent, body.kind)) {
    throw new ApiProblem('agent_not_permitted', {
      detail: `${agent.name} was approved to suggest only ${(agent.proposes ?? []).join(' and ') || 'nothing'}.`,
    });
  }

  const { data: matter, error: matterError } = await ctx.db.from('matters').select('notion_id').eq('notion_id', body.matter_id).maybeSingle();
  if (matterError && matterError.code !== '22P02') throw new Error(`matters read failed: ${matterError.message}`);
  if (!matter) throw new ApiProblem('not_found');

  if (body.expires_at && new Date(body.expires_at).getTime() <= now()) {
    throw new ApiProblem('validation_failed', { errors: [{ pointer: '/expires_at', detail: 'already past' }] });
  }

  if (body.dedupe_key) {
    const seen = await existingByKey(ctx, body.dedupe_key);
    if (seen) return { status: 200, body: { ...seen, deduplicated: true } };
  }
  const [today, firm] = await Promise.all([filedToday(ctx), getFirmConfig(ctx.firmId)]);
  if (today >= firm.proposalsPerDay) {
    throw new ApiProblem('rate_limited', { detail: new ProposalLimitError(firm.proposalsPerDay).message });
  }

  const app = {
    installationId: ctx.app.installationId,
    evidence: body.evidence ?? [],
    expiresAt: body.expires_at ? new Date(body.expires_at).toISOString() : null,
    dedupeKey: body.dedupe_key ?? null,
  };
  const base = {
    matterId: body.matter_id,
    source: 'app',
    confidence: body.confidence ?? 0,
    reasoning: body.reasoning ?? '',
    app,
  };

  let input: ProposalInput;
  let entityName: string;
  if (body.kind === 'task') {
    input = { ...base, kind: 'task', payload: body.payload };
    entityName = body.payload.name;
  } else {
    // The rule set is read as the app's account, and the deadlines computed
    // now, so the person deciding sees the dates Accept would make.
    const ruleSet = await fetchRuleSetById(ctx.db, ctx.firmId, body.payload.rule_set_id);
    if (!ruleSet) throw new ApiProblem('validation_failed', { errors: [{ pointer: '/payload/rule_set_id', detail: 'not one of the firm’s rule sets' }] });
    const items = await calculateDeadlinesFromRuleSet(ruleSet, body.payload.trigger_date);
    input = {
      ...base,
      kind: 'deadline_chain',
      ruleSetId: ruleSet.id,
      ruleSetName: ruleSet.name,
      triggerDate: body.payload.trigger_date,
      triggerLabel: body.payload.trigger_label ?? ruleSet.triggerEventLabel ?? '',
      proposedItems: items,
    };
    entityName = ruleSet.name;
  }

  let filed: { id: number; duplicate: boolean } | null;
  let runId = 0;
  try {
    filed = await withAgentRun(
      agentId,
      {
        firmId: ctx.firmId,
        trigger: 'api',
        triggeredBy: ctx.app.installationId,
        installationId: ctx.app.installationId,
        input: { kind: body.kind, matter_id: body.matter_id, dedupe_key: body.dedupe_key ?? null, request_id: ctx.requestId },
      },
      async (run) => {
        runId = run.runId;
        const result = await fileProposal(run, input);
        run.setSummary(result ? `${result.duplicate ? 'Already filed' : 'Filed'} suggestion ${result.id}` : 'Filed nothing');
        return result;
      },
    );
  } catch (err) {
    if (err instanceof AgentDisabledError || err instanceof AgentNotPermittedError) throw new ApiProblem('agent_not_permitted');
    if (err instanceof ProposalLimitError) throw new ApiProblem('rate_limited', { detail: err.message });
    if (err instanceof ProposalInvalidError) throw new ApiProblem('validation_failed', { errors: err.problems });
    throw err;
  }
  if (!filed) throw new Error('the suggestion collided with one that could not be read back');

  const dto = await readBack(ctx, filed.id);
  if (filed.duplicate) return { status: 200, body: { ...dto, deduplicated: true } };

  logAgentAudit({
    firmId: ctx.firmId,
    entityType: 'AgentProposal',
    entityId: String(filed.id),
    entityName,
    action: 'filed',
    newValue: `${body.kind} on ${body.matter_id}`,
    agentId,
    agentName: `${agent.name} (${ctx.app.name})`,
    agentRunId: runId,
    appId: ctx.app.id,
    installationId: ctx.app.installationId,
    ipAddress: ctx.ip,
  });
  return { status: 201, body: dto };
}

export function listAppProposals(ctx: ApiContext, page: PageRequest, query: { status?: ProposalDto['status'] }): Promise<Page<ProposalDto>> {
  if (page.after !== null && typeof page.after !== 'number') {
    throw new ApiProblem('validation_failed', { errors: [{ pointer: '/cursor', detail: 'cursor is not one this API issued' }] });
  }
  const at = now();
  return listPage(getServiceDbForFirm(ctx.firmId), page, {
    table: 'agent_proposals',
    columns: PROPOSAL_COLUMNS,
    key: 'id',
    toDto: (r) => toProposal(r, at),
    updatedSince: { column: 'updated_at' },
    filter: (q) => {
      const own = q.eq('installation_id', ctx.app.installationId);
      return query.status ? own.eq('status', query.status) : own;
    },
  });
}
