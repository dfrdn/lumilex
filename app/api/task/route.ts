import { NextResponse } from 'next/server';
import { getSession } from '@/lib/session';
import { getSupabaseServerAuthClient } from '@/lib/supabase-server';
import { getServiceDbForFirm } from '@/lib/tenancy/service-db';
import { getClientIP } from '@/lib/audit';
import { ApiProblem } from '@/lib/api/v1/problem';
import { coreContextForSession } from '@/lib/core/context';
import { CoreForbidden } from '@/lib/core/errors';
import { createTask, updateTask } from '@/lib/core/tasks';

/*
 * The Tasks app's own write routes, on lib/core/tasks — the same functions
 * /api/v1/tasks calls, so a task made here and one made by an app are the
 * same record, audited as whoever made it.
 */

function failure(err: unknown, notFound: string): NextResponse {
  if (err instanceof ApiProblem && err.code === 'not_found') {
    return NextResponse.json({ error: notFound }, { status: 404 });
  }
  if (err instanceof CoreForbidden) return NextResponse.json({ error: err.message }, { status: 403 });
  const message = err instanceof Error ? err.message : 'Unknown error';
  console.error('[task] Error:', message);
  return NextResponse.json({ error: message }, { status: 500 });
}

export async function POST(req: Request) {
  const session = await getSession();
  if (!session?.user?.notionUserId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { name, matterId, dueDate, priority, assigneeIds } = await req.json();

  if (!name || typeof name !== 'string') {
    return NextResponse.json({ error: 'Name is required' }, { status: 400 });
  }

  try {
    const ctx = coreContextForSession(session, await getSupabaseServerAuthClient(), 'tasks', { ip: getClientIP(req) });
    await createTask(ctx, {
      name,
      matter_id: typeof matterId === 'string' ? matterId : '',
      due_date: dueDate ?? null,
      priority: priority ?? undefined,
      assignee_ids: Array.isArray(assigneeIds) ? assigneeIds : undefined,
    });
    return NextResponse.json({ ok: true });
  } catch (err: unknown) {
    return failure(err, 'Matter not found');
  }
}

/**
 * PATCH — toggle a task's `done` flag.
 *
 * Authorization is assignee-based (or a managing role), in
 * `personMayUpdateTask`: a task can be assigned to someone who isn't on its
 * matter's team, so the RLS matter-access gate on `tasks` would wrongly 404
 * the assignee's own write. lib/core reads it through the person's own client
 * first and reaches for the firm-scoped service client only for a task RLS
 * hides from them.
 */
export async function PATCH(req: Request) {
  const session = await getSession();
  if (!session?.user?.notionUserId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { id, done } = await req.json();
  if (!id || typeof id !== 'string') {
    return NextResponse.json({ error: 'Missing id' }, { status: 400 });
  }
  if (typeof done !== 'boolean') {
    return NextResponse.json({ error: 'done must be boolean' }, { status: 400 });
  }

  try {
    const ctx = coreContextForSession(session, await getSupabaseServerAuthClient(), 'tasks', { ip: getClientIP(req) });
    await updateTask(ctx, id, { done }, { assigneeDb: getServiceDbForFirm(session.firmId) });
    return NextResponse.json({ ok: true, done });
  } catch (err: unknown) {
    return failure(err, 'Task not found');
  }
}
