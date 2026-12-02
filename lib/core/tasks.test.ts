import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { TASK_STATUS } from '@/lib/task-status';
import { getTask, listAllTasks, personMayUpdateTask, taskUpdate, updateTask } from './tasks';
import type { CoreContext } from './context';

vi.mock('@/lib/audit', () => ({ logAudit: vi.fn(), logAppAudit: vi.fn() }));

const person = (role: 'lawyer' | 'partner' | 'admin' | 'super_user' | 'finance') =>
  ({ kind: 'person' as const, personId: 'p-1', name: 'P', role });

describe('personMayUpdateTask', () => {
  it('lets an assignee change their own task, whatever their role', () => {
    expect(personMayUpdateTask(person('lawyer'), ['p-2', 'p-1'])).toBe(true);
    expect(personMayUpdateTask(person('finance'), ['p-1'])).toBe(true);
  });

  it('lets a managing role change any task', () => {
    for (const role of ['partner', 'admin', 'super_user'] as const) expect(personMayUpdateTask(person(role), []), role).toBe(true);
  });

  it('refuses anyone else, a lawyer on the matter included', () => {
    expect(personMayUpdateTask(person('lawyer'), ['p-2'])).toBe(false);
    expect(personMayUpdateTask(person('finance'), [])).toBe(false);
  });
});

describe('taskUpdate', () => {
  it('marks done, and un-marking a done task puts it back in progress', () => {
    expect(taskUpdate({ done: true }, TASK_STATUS.NOT_STARTED)).toEqual({ done: true, status: TASK_STATUS.DONE });
    expect(taskUpdate({ done: false }, TASK_STATUS.DONE)).toEqual({ done: false, status: TASK_STATUS.IN_PROGRESS });
    expect(taskUpdate({ done: false }, TASK_STATUS.NOT_STARTED)).toEqual({ done: false, status: TASK_STATUS.NOT_STARTED });
  });

  it('lets a status decide done, and ignores done beside it', () => {
    expect(taskUpdate({ status: TASK_STATUS.DONE }, null)).toEqual({ status: TASK_STATUS.DONE, done: true });
    expect(taskUpdate({ status: TASK_STATUS.IN_PROGRESS, done: true }, null)).toEqual({ status: TASK_STATUS.IN_PROGRESS, done: false });
  });

  it('carries the other fields as given, and nothing it was not given', () => {
    expect(taskUpdate({ name: 'N', due_date: null, priority: 'High', assignee_ids: ['p-1'] }, TASK_STATUS.DONE))
      .toEqual({ name: 'N', due_date: null, priority: 'High', assignee_ids: ['p-1'] });
    expect(taskUpdate({}, TASK_STATUS.DONE)).toEqual({});
  });
});

type TaskRow = { notion_id: string; name: string; matter_id: string | null; done: boolean; status: string; assignee_ids: string[] };

/**
 * Just enough of a PostgREST builder over rows in memory, counting the reads
 * and writes it is asked for. `writable` says which rows an UPDATE may touch —
 * RLS can let a row be read and still match none of it on a write.
 */
function fakeDb(rows: TaskRow[], writable: (r: TaskRow) => boolean = () => true): SupabaseClient & { reads: number; writes: number } {
  const db = {
    reads: 0,
    writes: 0,
    from() {
      let out = [...rows];
      let limit = Infinity;
      let patch: Partial<TaskRow> | null = null;
      const q = {
        select: () => q,
        update: (p: Partial<TaskRow>) => { patch = p; return q; },
        eq: (c: keyof TaskRow, v: unknown) => { out = out.filter((r) => r[c] === v); return q; },
        neq: (c: keyof TaskRow, v: unknown) => { out = out.filter((r) => r[c] !== v); return q; },
        gt: (c: keyof TaskRow, v: string) => { out = out.filter((r) => String(r[c]) > v); return q; },
        contains: (c: 'assignee_ids', v: string[]) => { out = out.filter((r) => v.every((x) => r[c].includes(x))); return q; },
        order: (c: keyof TaskRow) => { out.sort((a, b) => (String(a[c]) < String(b[c]) ? -1 : 1)); return q; },
        limit: (n: number) => { limit = n; return q; },
        maybeSingle: async () => {
          if (!patch) { db.reads++; return { data: out[0] ?? null, error: null }; }
          const hit = out.filter(writable);
          db.writes += hit.length;
          return { data: hit[0] ? { ...hit[0], ...patch } : null, error: null };
        },
        then: (resolve: (r: { data: TaskRow[]; error: null }) => unknown) => { db.reads++; return resolve({ data: out.slice(0, limit), error: null }); },
      };
      return q;
    },
  };
  return db as unknown as SupabaseClient & { reads: number; writes: number };
}

const row = (id: string, over: Partial<TaskRow> = {}): TaskRow => ({
  notion_id: id, name: id, matter_id: 'm-1', done: false, status: TASK_STATUS.NOT_STARTED, assignee_ids: [], ...over,
});

const ctxFor = (db: SupabaseClient, actor: CoreContext['actor']): CoreContext => ({
  firmId: 'f', db, scopes: new Set(['tasks:read', 'tasks:write']), actor, ip: null,
});
const lawyer = { kind: 'person' as const, personId: 'p-1', name: 'P', role: 'lawyer' as const };
const app = { kind: 'app' as const, principalId: 'svc-1', installationId: 'i', appId: 'a', appName: 'A', tokenId: 't' };

describe('listAllTasks', () => {
  // What RLS shows the lawyer, and the firm's whole book behind the scoped service client.
  const visible = [row('task-a'), row('task-b', { done: true, status: TASK_STATUS.DONE })];
  const firm = [
    ...visible,
    row('task-c', { matter_id: 'm-9', assignee_ids: ['p-1'] }),
    row('task-d', { matter_id: 'm-9', assignee_ids: ['p-2'] }),
    row('task-e', { matter_id: 'm-9', assignee_ids: ['p-1'], done: true, status: TASK_STATUS.DONE }),
  ];

  it('adds the open tasks assigned to the person on matters RLS hides, and nothing else of the firm', async () => {
    const tasks = await listAllTasks(ctxFor(fakeDb(visible), lawyer), { open: true }, { assigneeDb: fakeDb(firm) });
    expect(tasks.map((t) => t.id)).toEqual(['task-a', 'task-c']);
  });

  it('never lists a task twice when RLS already shows it', async () => {
    const both = [row('task-a', { assignee_ids: ['p-1'] })];
    const tasks = await listAllTasks(ctxFor(fakeDb(both), lawyer), {}, { assigneeDb: fakeDb(both) });
    expect(tasks.map((t) => t.id)).toEqual(['task-a']);
  });

  it('an app is never handed the firm: its own client is all it reads', async () => {
    const service = fakeDb(firm);
    const tasks = await listAllTasks(ctxFor(fakeDb(visible), app), {}, { assigneeDb: service });
    expect(tasks.map((t) => t.id)).toEqual(['task-a', 'task-b']);
    expect(service.reads).toBe(0);
  });

  it('walks past one page, so a long list is never cut at a page', async () => {
    const many = Array.from({ length: 450 }, (_, i) => row(`task-${String(i).padStart(4, '0')}`));
    const tasks = await listAllTasks(ctxFor(fakeDb(many), lawyer), {});
    expect(tasks).toHaveLength(450);
    expect(new Set(tasks.map((t) => t.id)).size).toBe(450);
  });
});

describe('getTask', () => {
  const hidden = [row('task-c', { matter_id: 'm-9', assignee_ids: ['p-1'] }), row('task-d', { matter_id: 'm-9', assignee_ids: ['p-2'] })];

  it('opens a task assigned to the person on a matter RLS hides', async () => {
    expect((await getTask(ctxFor(fakeDb([]), lawyer), 'task-c', { assigneeDb: fakeDb(hidden) })).id).toBe('task-c');
  });

  it('is not found for a hidden task the person is not assigned, or without the injection', async () => {
    await expect(getTask(ctxFor(fakeDb([]), lawyer), 'task-d', { assigneeDb: fakeDb(hidden) })).rejects.toMatchObject({ code: 'not_found' });
    await expect(getTask(ctxFor(fakeDb([]), lawyer), 'task-c')).rejects.toMatchObject({ code: 'not_found' });
  });

  it('an app never reaches past its own client', async () => {
    const service = fakeDb(hidden);
    await expect(getTask(ctxFor(fakeDb([]), app), 'task-c', { assigneeDb: service })).rejects.toMatchObject({ code: 'not_found' });
    expect(service.reads).toBe(0);
  });
});

describe('updateTask', () => {
  // RLS on a task with no matter: the roles that read every matter read it, and no JWT writes it.
  const matterless = row('task-n', { matter_id: null, assignee_ids: ['p-1'] });
  const readOnly = (rows: TaskRow[]) => fakeDb(rows, (r) => r.matter_id !== null);
  const as = (role: 'lawyer' | 'partner' | 'admin' | 'finance', personId = 'p-1') =>
    ({ kind: 'person' as const, personId, name: 'P', role });

  it('marks a task with no matter done for an assignee who can read it but not write it', async () => {
    const authed = readOnly([matterless]);
    const service = fakeDb([matterless]);
    const task = await updateTask(ctxFor(authed, as('finance')), 'task-n', { done: true }, { assigneeDb: service });
    expect(task.done).toBe(true);
    expect(authed.writes).toBe(0);
    expect(service.writes).toBe(1);
  });

  it('lets a managing role close a task with no matter it is not assigned', async () => {
    for (const role of ['partner', 'admin'] as const) {
      const service = fakeDb([matterless]);
      const task = await updateTask(ctxFor(readOnly([matterless]), as(role, 'p-9')), 'task-n', { done: true }, { assigneeDb: service });
      expect(task.done, role).toBe(true);
      expect(service.writes, role).toBe(1);
    }
  });

  it('refuses, rather than losing, a task with no matter for anyone else who can read it', async () => {
    const service = fakeDb([matterless]);
    await expect(updateTask(ctxFor(readOnly([matterless]), as('finance', 'p-9')), 'task-n', { done: true }, { assigneeDb: service }))
      .rejects.toThrow(/not one of its assignees/);
    expect(service.writes).toBe(0);
  });

  it('writes a task on a matter through the caller\'s own client', async () => {
    const onMatter = row('task-m', { assignee_ids: ['p-1'] });
    const authed = fakeDb([onMatter]);
    const service = fakeDb([onMatter]);
    await updateTask(ctxFor(authed, as('lawyer')), 'task-m', { done: true }, { assigneeDb: service });
    expect(authed.writes).toBe(1);
    expect(service.writes).toBe(0);
  });

  it('an app never reaches past its own client, even on a task with no matter', async () => {
    const service = fakeDb([matterless]);
    await expect(updateTask(ctxFor(readOnly([matterless]), app), 'task-n', { done: true }, { assigneeDb: service }))
      .rejects.toMatchObject({ code: 'not_found' });
    expect(service.reads + service.writes).toBe(0);
  });
});
