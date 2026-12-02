/*
 * The one refusal lib/core makes on a person's behalf that /api/v1 has no
 * word for. An app's reach is RLS alone, so it never meets this; a person
 * changing a task is held to the assignee rule as well (lib/core/tasks.ts).
 */
export class CoreForbidden extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CoreForbidden';
  }
}
