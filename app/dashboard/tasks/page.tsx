import type { Metadata } from 'next';
import { getSession } from '@/lib/session';
import { redirect } from 'next/navigation';

import { CheckSquare } from 'lucide-react';
import { getSupabaseServerAuthClient } from '@/lib/supabase-server';
import { getServiceDbForFirm } from '@/lib/tenancy/service-db';
import { coreContextForSession } from '@/lib/core/context';
import { listAllTasks } from '@/lib/core/tasks';
import type { TaskDto } from '@/lib/api/v1/dto/tasks';
import type { TaskListing } from '@/types/notion';
import PageHeader from '@/components/ui/PageHeader';
import TasksTable from './TasksTable';

export const metadata: Metadata = { title: 'Tasks' };

function toListing(t: TaskDto): TaskListing {
  return {
    id: t.id,
    url: '',
    name: t.name,
    matter: t.matter_name ?? '',
    dueDate: t.due_date,
    status: t.status ?? '',
    priority: t.priority ?? '',
    done: t.done,
    assigneeIds: t.assignee_ids,
  };
}

/** Undated last, then by due date, then by id — the order the table opens in. */
function byDue(a: TaskListing, b: TaskListing): number {
  if (a.dueDate !== b.dueDate) {
    if (!a.dueDate) return 1;
    if (!b.dueDate) return -1;
    return a.dueDate < b.dueDate ? -1 : 1;
  }
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/**
 * The open tasks the person may see, through lib/core/tasks on their own
 * client: every task on a matter they can open, and the tasks assigned to
 * them on matters they cannot — the assignee rule /api/task holds for writes.
 */
export default async function TasksPage() {
  const session = await getSession();
  if (!session?.user?.notionUserId) redirect('/login');

  const userId = session.user.notionUserId;
  const role = session.user.role ?? 'lawyer';
  const ctx = coreContextForSession(session, await getSupabaseServerAuthClient(), 'tasks');
  const tasks = (await listAllTasks(ctx, { open: true }, { assigneeDb: getServiceDbForFirm(session.firmId) }))
    .map(toListing)
    .sort(byDue);

  return (
    <>
      <PageHeader
        icon={<CheckSquare className="w-5 h-5" />}
        title="All Tasks"
        subtitle="Open tasks on your matters, and those assigned to you"
      />
      <TasksTable data={tasks} userId={userId} role={role} />
    </>
  );
}
