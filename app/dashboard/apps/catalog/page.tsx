import type { Metadata } from 'next';
import Link from 'next/link';
import { BookOpenCheck, Check, Plug, Store } from 'lucide-react';
import { requireRouteAccess } from '@/lib/nav/guard';
import { loadCatalogFirmView } from '@/lib/apps/catalog-firm';
import type { CatalogItem } from '@/lib/apps/catalog-view';
import PageHeader from '@/components/ui/PageHeader';
import SectionCard from '@/components/ui/SectionCard';
import EmptyState from '@/components/ui/EmptyState';
import { CARD } from '@/components/ui/tone';
import { MetaChip, StatusPill } from '@/components/ui/primitives';
import VerifiedMark from '@/components/apps/VerifiedMark';

// Listings change with the catalogs and installs with the firm: read fresh.
export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: 'App catalog' };

function ItemCard({ item }: { item: CatalogItem }) {
  return (
    <article className={`${CARD} flex flex-col gap-2 p-4`} data-catalog-item={item.id}>
      <header className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="truncate text-[15px] font-semibold text-stone-800 dark:text-stone-100">
            <Link href={`/dashboard/apps/catalog/${item.id}`} className="hover:underline">{item.name}</Link>
          </h3>
          <p className="text-[11px] text-stone-500 dark:text-stone-400">
            {item.publisher.name}{item.publisher.domain ? ` · ${item.publisher.domain}` : ' · domain not proved'}
          </p>
        </div>
        {item.unavailable === 'revoked' && <StatusPill label="Revoked" tone="rose" size="sm" />}
      </header>
      <p className="text-sm text-stone-600 dark:text-stone-300">{item.summary}</p>
      <VerifiedMark verified={item.verified} compact />
      {item.categories.length > 0 && (
        <div className="flex flex-wrap gap-1.5">{item.categories.map((c) => <MetaChip key={c}>{c}</MetaChip>)}</div>
      )}
      <Link href={`/dashboard/apps/catalog/${item.id}`} className="mt-auto pt-1 text-[12px] font-medium text-navy-700 hover:underline dark:text-navy-200">
        Details →
      </Link>
    </article>
  );
}

function Grid({ items }: { items: CatalogItem[] }) {
  return <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">{items.map((i) => <ItemCard key={i.id} item={i} />)}</div>;
}

export default async function CatalogPage() {
  const session = await requireRouteAccess('/dashboard/apps/catalog');
  const view = await loadCatalogFirmView(session.firmId);
  const apps = view.items.filter((i) => i.kind === 'connected');
  const packs = view.items.filter((i) => i.kind === 'content');

  return (
    <>
      <PageHeader
        icon={<Store className="w-5 h-5" />}
        title="App catalog"
        subtitle="Apps from outside your firm and content packs, from the catalogs your Lumilex trusts."
      />
      <div className="space-y-5">
        <p className="max-w-3xl text-sm text-stone-600 dark:text-stone-300">
          Whoever runs your Lumilex chooses which catalogs to trust. Each listing says who publishes it and whether a reviewer
          checked the exact version you would install. Verified is not a promise about the publisher: you still read and approve
          what each one may see. <Link href="/dashboard/apps" className="text-navy-700 hover:underline dark:text-navy-200">Back to Apps</Link>
        </p>

        {view.items.length === 0 && view.installed.length === 0 ? (
          <EmptyState message="No catalog is trusted on your Lumilex, or the ones that are list nothing yet. Apps your firm installs by address still work." />
        ) : (
          <>
            <SectionCard title="Apps from outside" icon={<Plug />} count={apps.length}>
              {apps.length === 0 ? <EmptyState message="Nothing more to install." /> : <Grid items={apps} />}
            </SectionCard>
            <SectionCard title="Content packs" icon={<BookOpenCheck />} count={packs.length}>
              {packs.length === 0 ? <EmptyState message="No content packs to add." /> : <Grid items={packs} />}
            </SectionCard>
            {view.installed.length > 0 && (
              <SectionCard title="Already in your firm" icon={<Check />} count={view.installed.length}>
                <ul className="divide-y divide-stone-100 text-[13px] dark:divide-white/5">
                  {view.installed.map((i) => (
                    <li key={i.id} className="flex items-baseline justify-between gap-2 py-2">
                      <Link href={i.kind === 'connected' ? `/dashboard/apps/${i.id}` : `/dashboard/apps/catalog/${i.id}`} className="text-stone-700 hover:underline dark:text-stone-200">
                        {i.name}
                      </Link>
                      <span className="text-[12px] text-stone-500 dark:text-stone-400">{i.kind === 'content' ? 'Content pack' : 'App'} · {i.publisher.name}</span>
                    </li>
                  ))}
                </ul>
              </SectionCard>
            )}
          </>
        )}
      </div>
    </>
  );
}
