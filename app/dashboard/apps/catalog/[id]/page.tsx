import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { BookOpenCheck, History, Plug, ShieldCheck, Store } from 'lucide-react';
import { requireRouteAccess } from '@/lib/nav/guard';
import { getFirmConfig } from '@/lib/firm/config';
import { getServiceDbForFirm } from '@/lib/tenancy/service-db';
import { loadCatalogFirmView, findCatalogListing } from '@/lib/apps/catalog-firm';
import { loadLiveInstallations } from '@/lib/apps/installations';
import { catalogStart } from '@/lib/apps/catalog-view';
import PageHeader from '@/components/ui/PageHeader';
import SectionCard from '@/components/ui/SectionCard';
import { Fact, MetaChip, StatusPill } from '@/components/ui/primitives';
import VerifiedMark from '@/components/apps/VerifiedMark';
import CatalogInstall from '@/components/apps/CatalogInstall';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  const listing = await findCatalogListing(id);
  return { title: listing?.entry.name ?? 'App catalog' };
}

const formatWhen = (iso: string) =>
  new Date(iso).toLocaleDateString('en-PH', { timeZone: 'Asia/Manila', dateStyle: 'medium' });

export default async function CatalogItemPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await requireRouteAccess(`/dashboard/apps/catalog/${id}`);
  const firmId = session.firmId;
  const [view, firm, installations, partners] = await Promise.all([
    loadCatalogFirmView(firmId),
    getFirmConfig(firmId),
    loadLiveInstallations(firmId),
    getServiceDbForFirm(firmId).from('team').select('person_id', { count: 'exact', head: true }).eq('role', 'partner').eq('active', true),
  ]);
  const item = view.items.find((i) => i.id === id) ?? view.installed.find((i) => i.id === id);
  if (!item) notFound();

  const installation = installations.get(id) ?? null;
  let installedByName: string | null = null;
  if (installation?.installedBy) {
    const { data } = await getServiceDbForFirm(firmId).from('team').select('name').eq('person_id', installation.installedBy).maybeSingle();
    installedByName = (data?.name as string | undefined) ?? null;
  }
  const start = catalogStart(item, { role: session.user.role, activePartners: partners.count ?? 0 });

  return (
    <>
      <PageHeader
        icon={item.kind === 'connected' ? <Plug className="w-5 h-5" /> : <BookOpenCheck className="w-5 h-5" />}
        title={item.name}
        subtitle={item.summary}
      />
      <div className="space-y-5">
        <SectionCard title={installation ? 'In your firm' : item.kind === 'connected' ? 'Install' : 'Add to your firm'} icon={<Store />}>
          {installation ? (
            <div className="space-y-2 text-[13px] text-stone-700 dark:text-stone-200">
              <StatusPill label={installation.status === 'suspended' ? 'Suspended' : 'Installed'} tone={installation.status === 'suspended' ? 'rose' : 'emerald'} size="sm" />
              <p>
                {item.kind === 'content' ? 'Added' : 'Installed'} on {formatWhen(installation.installedAt)}
                {installedByName ? ` by ${installedByName}` : ''}.
                {item.kind === 'content' && ' Its rule sets are your firm’s, in deadline chains.'}
              </p>
              {item.kind === 'connected' && (
                <Link href={`/dashboard/apps/${item.id}`} className="font-medium text-navy-700 hover:underline dark:text-navy-200">Its page in Apps →</Link>
              )}
            </div>
          ) : (
            <div className="space-y-3">
              {start.note && <p className="text-[13px] text-stone-600 dark:text-stone-300">{start.note}</p>}
              <CatalogInstall
                appId={item.id}
                kind={item.kind}
                appName={item.name}
                firmName={firm.name}
                canStart={start.canStart}
                startLabel={start.label}
              />
            </div>
          )}
        </SectionCard>

        <SectionCard title="Who made it, and who checked it" icon={<ShieldCheck />}>
          <div className="space-y-3">
            <VerifiedMark verified={item.verified} />
            <dl className="grid gap-3 sm:grid-cols-2">
              <Fact label="Publisher" value={item.publisher.name} />
              <Fact label="Its domain" value={item.publisher.domain ?? 'Not proved'} />
              {item.publisher.securityContact && <Fact label="Security contact" value={item.publisher.securityContact} />}
              <Fact label="Listed in" value={item.catalogName} />
              {item.verified?.version && <Fact label="Version reviewed" value={item.verified.version} />}
            </dl>
            {item.categories.length > 0 && (
              <div className="flex flex-wrap gap-1.5">{item.categories.map((c) => <MetaChip key={c}>{c}</MetaChip>)}</div>
            )}
          </div>
        </SectionCard>

        {item.kind === 'connected' && (
          <SectionCard title="Versions" icon={<History />} count={item.versions.length}>
            <ul className="divide-y divide-stone-100 text-[13px] dark:divide-white/5">
              {item.versions.map((v) => (
                <li key={v.version} className="flex flex-wrap items-baseline justify-between gap-2 py-2">
                  <span className="text-stone-700 dark:text-stone-200">{v.version}</span>
                  {v.revoked
                    ? <StatusPill label="Revoked" tone="rose" size="sm" hint={item.revokedReason ?? undefined} />
                    : <span className="font-mono text-[11px] text-stone-500 dark:text-stone-400 break-all">{v.manifestUrl}</span>}
                </li>
              ))}
            </ul>
            <p className="mt-2 text-[12px] text-stone-500 dark:text-stone-400">
              What it may see, and where it sends your data, is shown when you approve it, from its manifest — held to the exact
              version this catalog lists.
            </p>
          </SectionCard>
        )}
      </div>
    </>
  );
}
