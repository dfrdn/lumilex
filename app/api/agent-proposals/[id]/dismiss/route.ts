import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { getSession } from '@/lib/session';
import { getSupabaseServerAuthClient } from '@/lib/supabase-server';
import { getClientIP } from '@/lib/audit';
import { validateBody } from '@/lib/validation';
import { refuseUnlessAppInstalled } from '@/lib/apps/gate';
import { DISMISS_REASONS } from '@/lib/agents/dismissal';
import { dismissSuggestion } from '@/lib/agents/suggestions';

const dismissSchema = z.object({ reason: z.enum(DISMISS_REASONS) }).strict();

/**
 * POST /api/agent-proposals/[id]/dismiss — `{ reason }`, one of the fixed
 * reasons in lib/agents/dismissal.ts. The same read as accepting: a
 * suggestion the caller cannot see is not there. Allowed in the demo.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session?.user?.notionUserId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const off = await refuseUnlessAppInstalled(session.firmId, 'connected-apps');
  if (off) return off;
  const id = Number((await params).id);
  if (!Number.isSafeInteger(id) || id <= 0) return NextResponse.json({ error: 'Suggestion not found' }, { status: 404 });

  const validation = await validateBody(req, dismissSchema);
  if (!validation.success) return validation.response;

  const result = await dismissSuggestion({
    session,
    authed: await getSupabaseServerAuthClient(),
    id,
    reason: validation.data.reason,
    ip: getClientIP(req),
  });
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
  return NextResponse.json({ ok: true, status: result.status });
}
