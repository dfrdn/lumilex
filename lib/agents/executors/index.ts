import type { SuggestionPayload } from '../payloads';
import { executeDeadlineChain } from './deadline-chain';
import { executeTask } from './task';
import type { ApproverContext, ExecutedSuggestion } from './types';

export { ExecutionRefused, type ApproverContext, type ExecutedSuggestion } from './types';

/** Run an accepted suggestion as the person accepting it. */
export function executeSuggestion(ctx: ApproverContext, matterId: string, s: SuggestionPayload): Promise<ExecutedSuggestion> {
  return s.kind === 'task' ? executeTask(ctx, matterId, s.payload) : executeDeadlineChain(ctx, matterId, s.payload);
}
