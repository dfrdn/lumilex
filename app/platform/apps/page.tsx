import type { Metadata } from 'next';
import Link from 'next/link';
import { headers } from 'next/headers';
import { getOperatorSession } from '@/lib/platform/auth';
import { findFirmForOperator, listAppPolicy, listFirmsForOperator } from '@/lib/platform/firms';
import { readFirmInstallations } from '@/lib/platform/firm-detail';
import { APPS, appById } from '@/lib/apps/registry';
import { isSwitchable } from '@/lib/apps/install-unit';
import { logOperatorAudit } from '@/lib/audit';
import AppBlockList from '@/components/platform/AppBlockList';
import CatalogsSection from '@/components/platform/CatalogsSection';
import { listCatalogs } from '@/lib/apps/catalog-store';
import { loadPlatformSettings } from '@/lib/apps/instance-policy';
import { KNOWN_CATALOGS } from '@/lib/platform/known-catalogs';
import { Panel } from '@/components/platform/form-ui';

export const metadata: Metadata = { title: 'Apps' };

const ORIGIN: Record<string, string> = {
  consent: 'installed by',
  provisioned: 'installed at setup',
  migrated: 'carried over',
};

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString('en-PH', { timeZone: 'Asia/Manila', dateStyle: 'medium' });
}

/**
 * The instance's apps: the block list, and which firm has installed what.
 * The per-firm counts are a platform-level fact, like the firms list, and are
 * not audited; opening one firm's installations is a look inside that tenant
 * and lands in its own audit log.
 */
export default async function PlatformAppsPage({ searchParams }: { searchParams: Promise<{ firm?: string }> }) {
  const operator = await getOperatorSession();
  if (!operator) return null;

  const { firm: firmParam } = await searchParams;
  const [policy, firms, catalogs, settings] = await Promise.all([
    listAppPolicy(), listFirmsForOperator(), listCatalogs(), loadPlatformSettings(),
  ]);
  const revoked = policy.filter((p) => p.revokedVersions.length > 0);
  const counts = await Promise.all(firms.map(async (f) => ({ firm: f, installed: (await readFirmInstallations(f.id)).length })));

  const opened = firmParam ? await findFirmForOperator(firmParam) : null;
  const openedInstallations = opened ? await readFirmInstallations(opened.id) : [];
  if (opened) {
    logOperatorAudit({
      firmId: opened.id,
      entityType: 'App',
      entityName: opened.name,
      action: 'viewed',
      newValue: 'installations',
      operator,
      ipAddress: (await headers()).get('x-forwarded-for')?.split(',')[0]?.trim() ?? 'unknown',
    });
  }

  const switchable = APPS.filter(isSwitchable).map((a) => ({ id: a.id, name: a.name, feature: a.feature ?? null }));

  return (
    <>
      <div className="mb-6">
        <h1 className="font-serif text-2xl text-foreground tracking-tight">Apps</h1>
        <p className="text-sm text-[var(--text-secondary)] mt-1 max-w-3xl leading-relaxed">
          A firm&apos;s partners install its apps, after reading what each sends outside the firm. You entitle a firm
          to an app on its page and supply any credentials it needs; you can&apos;t install one for it. Here you choose
          the catalogs firms install from, block an app for every firm on this instance, and see who has installed what.
        </p>
      </div>

      <div className="space-y-6">
        <CatalogsSection initialCatalogs={catalogs} initialSettings={settings} known={KNOWN_CATALOGS} />

        {revoked.length > 0 && (
          <Panel title="Revoked by a catalog" description="Versions a trusted catalog says must not run. Each daily run suspends them in every firm, if you let it above.">
            <ul className="divide-y divide-[var(--border-color)] rounded-lg border border-[var(--border-color)]">
              {revoked.map((r) => (
                <li key={r.appId} className="px-3 py-2.5 text-xs text-[var(--text-secondary)]">
                  <span className="font-mono text-foreground">{r.appId}</span>
                  {' · '}
                  {r.revokedVersions.includes('*') ? 'every version' : r.revokedVersions.join(', ')}
                  {r.revokedReason ? ` · ${r.revokedReason}` : ''}
                </li>
              ))}
            </ul>
          </Panel>
        )}

        <AppBlockList apps={switchable} initial={policy} />

        <Panel title="Installations" description="Open a firm to see what it has installed, by whom and when. Opening one is recorded in that firm’s audit log.">
          <ul className="divide-y divide-[var(--border-color)] rounded-lg border border-[var(--border-color)]">
            {counts.map(({ firm, installed }) => (
              <li key={firm.id} className="px-3 py-2.5">
                <div className="flex items-center justify-between gap-3">
                  <Link href={`/platform/apps?firm=${firm.id}`} className="text-sm text-foreground hover:underline underline-offset-4">
                    {firm.name}
                  </Link>
                  <span className="text-xs text-[var(--text-secondary)]">{installed} installed</span>
                </div>
                {opened?.id === firm.id && (
                  <ul className="mt-2 space-y-1">
                    {openedInstallations.length === 0 && (
                      <li className="text-xs text-[var(--text-muted)]">Nothing installed.</li>
                    )}
                    {openedInstallations.map((i) => (
                      <li key={i.appId} className="text-xs text-[var(--text-secondary)]">
                        <span className="text-foreground">{appById(i.appId)?.name ?? i.appId}</span>
                        {' · '}
                        {ORIGIN[i.origin]}
                        {i.origin === 'consent' && i.installedByName ? ` ${i.installedByName}` : ''}
                        {' · '}
                        {formatDate(i.installedAt)}
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            ))}
          </ul>
        </Panel>
      </div>
    </>
  );
}
