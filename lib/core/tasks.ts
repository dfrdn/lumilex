import type { SupabaseClient } from '@supabase/supabase-js';
import { ApiProblem } from '@/lib/api/v1/problem';
import type { Page, PageRequest } from '@/lib/api/v1/paging';
import type { Row } from '@/lib/api/v1/dto/common';
import { TASK_COLUMNS, toTask, type TaskDto } from '@/lib/api/v1/dto/tasks';
import { mintId } from '@/lib/ids';
import { TASK_STATUS, type TaskStatus } from '@/lib/task-status';
import { recordAudit } from './audit';
import { requireScope, type CoreActor, type CoreContext } from './context';
import { CoreForbidden } from './errors';
import { getOne, listPage } from './queries';

/*
 * Tasks, for the Tasks app's own routes and for /api/v1 alike
 * (docs/rfcs/0001-implementation-spec.md, F3). Every read and write goes
 * through `ctx.db`, so RLS decides what either kind of caller reaches, and
 * each write is audited as whoever made it.
 */

export interface TaskListQuery {
  matter_id?: string;
  /** Only tasks not yet done: what the Tasks page lists. */
  open?: boolean;
}

type TaskSelect = Parameters<NonNullable<Parameters<typeof listPage>[2]['filter']>>[0];

function taskFilter(query: TaskListQuery): (q: TaskSelect) => TaskSelect {
  return (q) => {
    let out = q;
    if (query.matter_id) out = out.eq('matter_id', query.matter_id);
    if (query.open) out = out.eq('done', false).neq('status', TASK_STATUS.DONE);
    return out;
  };
}

export function listTasks(ctx: CoreContext, page: PageRequest, query: TaskListQuery = {}): Promise<Page<TaskDto>> {
  requireScope(ctx, 'tasks:read');
  return listPage(ctx.db, page, {
    table: 'tasks', columns: TASK_COLUMNS, key: 'notion_id', toDto: toTask, updatedSince: 'edited',
    filter: taskFilter(query),
  });
}

/**
 * For a person only: the firm's scoped service client, which reaches a task
 * on a matter outside the person's access (tasks' RLS has no assignee arm).
 * It reads only tasks the person is an assignee of, and writes only tasks
 * `personMayUpdateTask` admits them to — a task assigned to them, or, for a
 * managing role, a task with no matter, which RLS lets them read but no JWT
 * write — and only after their own client has had its say. An app is never
 * handed one and never meets it.
 */
export interface AssigneeOptions {
  assigneeDb?: SupabaseClient;
}

const WALK_LIMIT = 200;

async function walk(db: SupabaseClient, query: TaskListQuery, narrow?: (q: TaskSelect) => TaskSelect): Promise<TaskDto[]> {
  const out: TaskDto[] = [];
  const base = taskFilter(query);
  let after: string | number | null = null;
  for (;;) {
    const page: Page<TaskDto> = await listPage(db, { limit: WALK_LIMIT, after, updatedSince: null }, {
      table: 'tasks', columns: TASK_COLUMNS, key: 'notion_id', toDto: toTask,
      filter: (q) => (narrow ? narrow(base(q)) : base(q)),
    });
    out.push(...page.data);
    if (!page.next_cursor || page.data.length === 0) return out;
    after = page.data[page.data.length - 1].id;
  }
}

/**
 * Every task the caller may see, a page at a time so PostgREST's 1,000-row
 * cap is never reached: what RLS returns on the caller's own client, and, for
 * a person handed `assigneeDb`, the tasks they are assigned on matters RLS
 * hides from them — the same assignee rule `updateTask` applies to writes.
 */
export async function listAllTasks(ctx: CoreContext, query: TaskListQuery = {}, options: AssigneeOptions = {}): Promise<TaskDto[]> {
  requireScope(ctx, 'tasks:read');
  const own = await walk(ctx.db, query);
  if (ctx.actor.kind !== 'person' || !options.assigneeDb) return own;
  const personId = ctx.actor.personId;
  const assigned = await walk(options.assigneeDb, query, (q) => q.contains('assignee_ids', [personId]));
  const seen = new Set(own.map((t) => t.id));
  return [...own, ...assigned.filter((t) => !seen.has(t.id) && t.assignee_ids.includes(personId))];
}

/** One task. A person handed `assigneeDb` also reaches a task they are assigned, on a matter RLS hides from them. */
export async function getTask(ctx: CoreContext, id: string, options: AssigneeOptions = {}): Promise<TaskDto> {
  requireScope(ctx, 'tasks:read');
  try {
    return toTask(await getOne(ctx.db, 'tasks', TASK_COLUMNS, 'notion_id', id));
  } catch (err) {
    if (!(err instanceof ApiProblem) || err.code !== 'not_found' || ctx.actor.kind !== 'person' || !options.assigneeDb) throw err;
    const task = toTask(await getOne(options.assigneeDb, 'tasks', TASK_COLUMNS, 'notion_id', id));
    if (!task.assignee_ids.includes(ctx.actor.personId)) throw err;
    return task;
  }
}

export interface TaskInput {
  name: string;
  matter_id: string;
  due_date?: string | null;
  priority?: string;
  assignee_ids?: string[];
  status?: TaskStatus;
}

/** A task on a matter the caller's access reaches; otherwise the matter is not there (`not_found`). */
export async function createTask(ctx: CoreContext, input: TaskInput): Promise<TaskDto> {
  requireScope(ctx, 'tasks:write');
  const matter = await getOne(ctx.db, 'matters', 'notion_id, name', 'notion_id', input.matter_id);
  const now = new Date().toISOString();
  const status = input.status ?? TASK_STATUS.NOT_STARTED;
  const { data, error } = await ctx.db
    .from('tasks')
    .insert({
      firm_id: ctx.firmId,
      notion_id: mintId('task'),
      notion_url: '',
      name: input.name,
      matter_id: input.matter_id,
      matter_name: (matter.name as string | null) ?? '',
      due_date: input.due_date ?? null,
      status,
      priority: input.priority ?? '',
      done: status === TASK_STATUS.DONE,
      assignee_ids: input.assignee_ids ?? [],
      notes: '',
      created_time: now,
      notion_last_edited_at: now,
      synced_at: now,
    })
    .select(TASK_COLUMNS)
    .single();
  if (error) {
    if (error.code === '42501') throw new ApiProblem('not_found');
    throw new Error(`task insert failed: ${error.message}`);
  }
  const task = toTask(data as unknown as Row);
  recordAudit(ctx, { entityType: 'Task', entityId: task.id, entityName: task.name, action: 'created' });
  return task;
}

export interface TaskPatch {
  name?: string;
  due_date?: string | null;
  priority?: string;
  assignee_ids?: string[];
  status?: TaskStatus;
  /** Marks it done, or not; un-marking a done task puts it back in progress. Ignored beside `status`. */
  done?: boolean;
}

/**
 * Who may change a task when a person asks: one of its assignees, or a
 * managing role. A task can be assigned to someone who is not on its matter's
 * team, which is why this is a rule of its own rather than RLS. Pure.
 */
export function personMayUpdateTask(actor: Extract<CoreActor, { kind: 'person' }>, assigneeIds: readonly string[]): boolean {
  if (assigneeIds.includes(actor.personId)) return true;
  return actor.role === 'admin' || actor.role === 'super_user' || actor.role === 'partner';
}

/** The column changes `patch` makes to a task whose status is now `current`. Pure. */
export function taskUpdate(patch: TaskPatch, current: string | null): Record<string, unknown> {
  const update: Record<string, unknown> = {};
  if (patch.name !== undefined) update.name = patch.name;
  if (patch.due_date !== undefined) update.due_date = patch.due_date;
  if (patch.priority !== undefined) update.priority = patch.priority;
  if (patch.assignee_ids !== undefined) update.assignee_ids = patch.assignee_ids;
  if (patch.status !== undefined) {
    update.status = patch.status;
    update.done = patch.status === TASK_STATUS.DONE;
  } else if (patch.done !== undefined) {
    update.done = patch.done;
    update.status = patch.done ? TASK_STATUS.DONE : current === TASK_STATUS.DONE ? TASK_STATUS.IN_PROGRESS : current;
  }
  return update;
}

export type UpdateTaskOptions = AssigneeOptions;

const TASK_GUARD_COLUMNS = 'notion_id, matter_id, status, assignee_ids';

async function readGuard(db: SupabaseClient, id: string): Promise<Row | null> {
  const { data, error } = await db.from('tasks').select(TASK_GUARD_COLUMNS).eq('notion_id', id).maybeSingle();
  if (error) throw new Error(`task read failed: ${error.message}`);
  return (data as Row | null) ?? null;
}

export async function updateTask(ctx: CoreContext, id: string, patch: TaskPatch, options: UpdateTaskOptions = {}): Promise<TaskDto> {
  requireScope(ctx, 'tasks:write');
  let db = ctx.db;
  let row = await readGuard(db, id);
  if (!row && ctx.actor.kind === 'person' && options.assigneeDb) {
    db = options.assigneeDb;
    row = await readGuard(db, id);
  }
  if (!row) throw new ApiProblem('not_found');
  if (ctx.actor.kind === 'person' && !personMayUpdateTask(ctx.actor, (row.assignee_ids as string[] | null) ?? [])) {
    throw new CoreForbidden("You can't update this task — you're not one of its assignees.");
  }
  // A task with no matter is readable by the roles that read every matter but
  // writable by no JWT (tasks_matter_write needs the matter), so once the rule
  // above has admitted the person, the write goes through the firm's client.
  if (row.matter_id == null && ctx.actor.kind === 'person' && options.assigneeDb) db = options.assigneeDb;

  const { data, error } = await db
    .from('tasks')
    .update({ ...taskUpdate(patch, (row.status as string | null) ?? null), notion_last_edited_at: new Date().toISOString() })
    .eq('notion_id', id)
    .select(TASK_COLUMNS)
    .maybeSingle();
  if (error) {
    if (error.code === '42501') throw new ApiProblem('not_found');
    throw new Error(`task update failed: ${error.message}`);
  }
  if (!data) throw new ApiProblem('not_found');
  const task = toTask(data as unknown as Row);
  recordAudit(ctx, {
    entityType: 'Task', entityId: task.id, entityName: task.name, action: 'updated',
    fieldChanged: Object.keys(patch).join(', '),
  });
  return task;
}
