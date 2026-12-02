import { notFound, redirect } from 'next/navigation';
import { getSession } from '@/lib/session';
import { getSupabaseServerAuthClient } from '@/lib/supabase-server';
import { provisionAnchor, type CodeUnit } from '@/lib/codes/model';

/**
 * /dashboard/library/codes/labor/237 → the Labor Code's Library page at
 * article 237; /dashboard/library/codes/labor → the page itself.
 */
export default async function CodeRedirect({ params }: { params: Promise<{ code: string; number?: string[] }> }) {
  const session = await getSession();
  if (!session?.user?.notionUserId) redirect('/login');

  const { code, number } = await params;
  const num = number?.[0] ? decodeURIComponent(number[0]) : null;
  if (!/^[a-z0-9_]{1,40}$/.test(code) || (num !== null && !/^\d{1,4}(-?[A-Za-z]{1,2})?$/.test(num))) notFound();

  const supabase = await getSupabaseServerAuthClient();
  const { data: row } = await supabase
    .from('legal_codes')
    .select('kb_page_id, unit')
    .eq('firm_id', session.firmId)
    .eq('id', code)
    .maybeSingle<{ kb_page_id: number | null; unit: CodeUnit }>();
  if (!row?.kb_page_id) notFound();

  redirect(`/dashboard/library/${row.kb_page_id}${num ? `#${provisionAnchor(row.unit, num.toUpperCase())}` : ''}`);
}
