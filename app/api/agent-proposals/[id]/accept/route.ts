import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { getSession } from '@/lib/session';
import { getSupabaseServerAuthClient } from '@/lib/supabase-server';
import { getClientIP } from '@/lib/audit';
import { validateBody } from '@/lib/validation';
import { refuseUnlessAppInstalled } from '@/lib/apps/gate';
import { acceptSuggestion } from '@/lib/agents/suggestions';

const acceptSchema = z.object({ edits: z.record(z.string(), z.unknown()).optional() }).strict();

/**
 * POST /api/agent-proposals/[id]/accept — `{ edits? }`. Accepting acts as the
 * person accepting: their own client reads the suggestion (404 when RLS hides
 * it), it is parsed again with their edits, and it runs through lib/core on
 * that client, so it does only what they could do directly and is audited as
 * them. Allowed in the demo: the nightly reset puts back what it made.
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

  const validation = await validateBody(req, acceptSchema);
  if (!validation.success) return validation.response;

  const result = await acceptSuggestion({
    session,
    authed: await getSupabaseServerAuthClient(),
    id,
    edits: validation.data.edits,
    ip: getClientIP(req),
  });
  if (!result.ok) return NextResponse.json({ error: result.error, problems: result.problems }, { status: result.status });
  return NextResponse.json({ ok: true, status: result.status, created: result.created });
}
