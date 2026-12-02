import { createDeadlineChain } from '@/lib/legal/deadline-chains';
import { mayEditDeadlineChains } from '@/lib/legal/deadline-access';
import type { DeadlineChainPayload } from '../payloads';
import { ExecutionRefused, type ApproverContext, type ExecutedSuggestion } from './types';

/**
 * A deadline-chain suggestion, made by createDeadlineChain on the approver's
 * authed client after the role check POST /api/deadlines makes: a lawyer who
 * could not start a chain on the matter page cannot by accepting one.
 */
export async function executeDeadlineChain(
  ctx: ApproverContext,
  matterId: string,
  payload: DeadlineChainPayload,
): Promise<ExecutedSuggestion> {
  if (!mayEditDeadlineChains(ctx.role)) throw new ExecutionRefused(403, 'Forbidden');
  if (ctx.core.actor.kind !== 'person') throw new ExecutionRefused(403, 'Forbidden');
  const result = await createDeadlineChain(ctx.core.db, {
    firmId: ctx.core.firmId,
    matterId,
    ruleSetId: payload.rule_set_id,
    triggerDate: payload.trigger_date,
    createdBy: ctx.core.actor.personId,
  });
  if (result.error || !result.chain) {
    const status = result.status === 400 || result.status === 404 ? result.status : 500;
    throw new ExecutionRefused(status, result.error ?? 'Failed to create deadline chain');
  }
  const items = Array.isArray(result.chain.deadline_chain_items) ? result.chain.deadline_chain_items.length : 0;
  return { created: { type: 'deadline_chain', id: result.chain.id as number, items } };
}
