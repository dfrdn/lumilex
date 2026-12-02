import type { Metadata } from 'next';
import { Lightbulb } from 'lucide-react';
import { requireRouteAccess } from '@/lib/nav/guard';
import { requireAppInstalled } from '@/lib/apps/gate';
import { getSupabaseServerAuthClient } from '@/lib/supabase-server';
import { listSuggestions } from '@/lib/agents/suggestions';
import PageHeader from '@/components/ui/PageHeader';
import SuggestionsBoard from '@/components/suggestions/SuggestionsBoard';

// Suggestions are decided one at a time by whoever gets there first: read fresh.
export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: 'Suggestions' };

/*
 * What connected apps' agents suggest for the matters this person can open
 * (docs/rfcs/0001-implementation-spec.md, I4). Read through their own client,
 * so RLS leaves out every matter they are not on. Nothing an app suggests
 * happens until someone accepts it here, and accepting acts as that person.
 */
export default async function SuggestionsPage() {
  const session = await requireRouteAccess('/dashboard/suggestions');
  await requireAppInstalled('connected-apps', session.firmId);
  const suggestions = await listSuggestions(session, await getSupabaseServerAuthClient());

  return (
    <>
      <PageHeader
        icon={<Lightbulb className="w-5 h-5" />}
        title="Suggestions"
        subtitle="Tasks and deadlines outside apps suggest for your matters. Nothing happens until you accept one, and accepting acts as you."
      />
      <SuggestionsBoard initial={suggestions} />
    </>
  );
}
