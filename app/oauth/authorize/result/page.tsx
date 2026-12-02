import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { Clock } from 'lucide-react';
import { getSession } from '@/lib/session';
import { CARD } from '@/components/ui/tone';
import Button from '@/components/ui/Button';
import SourceLink from '@/components/SourceLink';

export const metadata: Metadata = { title: 'Request sent' };

/** After an admin asks a partner to approve an outside app: what happens next. */
export default async function AuthorizeResultPage({ searchParams }: { searchParams: Promise<{ app?: string }> }) {
  const session = await getSession();
  if (!session) redirect('/login');
  const { app } = await searchParams;
  const name = (app ?? 'The app').slice(0, 60);
  return (
    <main data-oauth-view="requested" className="min-h-screen bg-stone-50 px-4 py-10 dark:bg-stone-950">
      <div className="mx-auto w-full max-w-xl space-y-4">
        <section className={`${CARD} space-y-3 p-5`}>
          <div className="flex items-start gap-3">
            <Clock className="mt-0.5 h-5 w-5 text-amber-600" />
            <div>
              <h1 className="text-base font-semibold text-stone-900 dark:text-stone-50">Waiting for a partner</h1>
              <p className="mt-1 text-[13px] text-stone-600 dark:text-stone-300">
                {name} is not installed yet. A partner has been asked to approve it. Once they do, open the app again and connect it: nothing has been shared with it.
              </p>
            </div>
          </div>
          <div className="flex justify-end"><Button href="/dashboard/apps/requests" variant="subtle">See requests</Button></div>
        </section>
        <p className="text-center text-[11px] text-stone-400"><SourceLink /></p>
      </div>
    </main>
  );
}
