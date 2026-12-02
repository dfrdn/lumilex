import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/session';
import { fetchAllRuleSets, fetchRuleSetsForMatterType } from '@/lib/legal/court-rules';
import { getSupabaseServerAuthClient } from '@/lib/supabase-server';
import { resolveProvisions } from '@/lib/rules/provisions';
import { isAppInstalled } from '@/lib/apps/gate';

// GET /api/court-rules?matterType=Litigation — the firm's rule sets (content
// and its own; none until the content is imported), each deadline carrying the Rules of Court provisions its legal basis names.
export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session?.user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const matterType = req.nextUrl.searchParams.get('matterType');

  const supabase = await getSupabaseServerAuthClient();
  const ruleSets = matterType
    ? await fetchRuleSetsForMatterType(supabase, session.firmId, matterType)
    : await fetchAllRuleSets(supabase, session.firmId);
  const provisions = await resolveProvisions(
    supabase,
    ruleSets.flatMap((rs) => rs.deadlines.map((d) => d.legalBasis)),
    { linkToLibrary: await isAppInstalled(session.firmId, 'library') },
  );
  const data = ruleSets.map((rs) => ({
    ...rs,
    deadlines: rs.deadlines.map((d) => ({ ...d, provisions: provisions.get(d.legalBasis) ?? [] })),
  }));

  return NextResponse.json({ data });
}
