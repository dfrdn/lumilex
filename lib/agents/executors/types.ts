import type { CoreContext } from '@/lib/core/context';

/*
 * What Accept runs (docs/rfcs/0001-implementation-spec.md, I3). An executor
 * takes the *approver's* context — their own authed client, their role — and
 * the payload as parsed again at accept, so the approval does exactly what
 * the approver could do directly, and fails the way that would have failed.
 */

export interface ApproverContext {
  core: CoreContext;
  role: string;
}

export interface ExecutedSuggestion {
  /** The record it made, for the proposal row and the person's link to it. */
  created: { type: 'task'; id: string; name: string } | { type: 'deadline_chain'; id: number; items: number };
}

/** Accept could not do it, as the approver: the status and words the direct route would have given. */
export class ExecutionRefused extends Error {
  constructor(readonly status: 400 | 403 | 404 | 500, message: string) {
    super(message);
    this.name = 'ExecutionRefused';
  }
}
