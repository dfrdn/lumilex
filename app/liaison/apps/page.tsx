import type { Metadata } from 'next';
import { Blocks } from 'lucide-react';
import { requireRouteAccess } from '@/lib/nav/guard';
import PageHeader from '@/components/ui/PageHeader';
import AppsDirectory from '@/components/apps/AppsDirectory';

// What is installed is read fresh: the dashboard's 30-second snapshot would offer
// to install an app a partner just installed.
export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: 'Apps' };

export default async function LiaisonAppsPage() {
  const session = await requireRouteAccess('/liaison/apps');

  return (
    <>
      <PageHeader
        icon={<Blocks className="w-5 h-5" />}
        title="Apps"
        subtitle="What’s in your firm’s Lumilex, what each part uses, and what it sends outside the firm."
      />
      <AppsDirectory session={session} />
    </>
  );
}
