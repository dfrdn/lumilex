import { NextResponse, type NextRequest } from 'next/server';
import { getSession } from '@/lib/session';
import { validateBody, appUninstallSchema } from '@/lib/validation';
import { runAppChange, targetApp } from '@/lib/apps/route-change';

/** Remove an app. Never refused for a block: narrowing is always allowed. */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session?.user?.notionUserId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const validation = await validateBody(req, appUninstallSchema);
  if (!validation.success) return validation.response;

  const { id } = await params;
  const target = await targetApp(session, id);
  if (!target.ok) return target.response;

  return runAppChange(req, session, target, { kind: 'uninstall' });
}
