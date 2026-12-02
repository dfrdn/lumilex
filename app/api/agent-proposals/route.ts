import { NextResponse } from 'next/server';
import { getSession } from '@/lib/session';
import { getSupabaseServerAuthClient } from '@/lib/supabase-server';
import { refuseUnlessAppInstalled } from '@/lib/apps/gate';
import { listSuggestions } from '@/lib/agents/suggestions';

/**
 * GET /api/agent-proposals — the suggestions waiting on the caller, read
 * through their own client: RLS (`has_matter_access`) leaves out every matter
 * they are not on, and nothing here widens that.
 */
export async function GET() {
  const session = await getSession();
  if (!session?.user?.notionUserId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const off = await refuseUnlessAppInstalled(session.firmId, 'connected-apps');
  if (off) return off;
  const suggestions = await listSuggestions(session, await getSupabaseServerAuthClient());
  return NextResponse.json({ data: suggestions }, { headers: { 'Cache-Control': 'no-store' } });
}
