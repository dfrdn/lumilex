import { ApiProblem } from '@/lib/api/v1/problem';
import { CoreForbidden } from '@/lib/core/errors';
import { ScopeError } from '@/lib/core/context';
import { createTask } from '@/lib/core/tasks';
import type { TaskPayload } from '../payloads';
import { ExecutionRefused, type ApproverContext, type ExecutedSuggestion } from './types';

/** A task suggestion, created through lib/core/tasks as the approver: the same call the Tasks app's own POST makes. */
export async function executeTask(ctx: ApproverContext, matterId: string, payload: TaskPayload): Promise<ExecutedSuggestion> {
  try {
    const task = await createTask(ctx.core, {
      name: payload.name,
      matter_id: matterId,
      due_date: payload.due_date ?? null,
      assignee_ids: payload.assignee_ids,
    });
    return { created: { type: 'task', id: task.id, name: task.name } };
  } catch (err) {
    if (err instanceof ScopeError || err instanceof CoreForbidden) throw new ExecutionRefused(403, err.message);
    if (err instanceof ApiProblem && err.code === 'not_found') throw new ExecutionRefused(404, 'Matter not found');
    throw err;
  }
}
