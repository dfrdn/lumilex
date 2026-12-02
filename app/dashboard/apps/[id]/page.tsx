import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import Link from 'next/link';
import { Blocks, Code2, History, Plug, ShieldCheck } from 'lucide-react';
import { requireRouteAccess } from '@/lib/nav/guard';
import { appById } from '@/lib/apps/registry';
import { installUnit, isSwitchable } from '@/lib/apps/install-unit';
import { consentDocument, disclosureGranted } from '@/lib/apps/consent';
import { changeInput, listConsents, listInternalApps, loadAppChangeFacts, reconsentSummary } from '@/lib/apps/state';
import { isInternalAppId } from '@/lib/apps/internal';
import { isConnectedAppId } from '@/lib/apps/connected-manifest';
import { appsForFirm } from '@/lib/apps/firm-apps';
import ConnectedAppPage from '@/components/apps/ConnectedAppPage';
import ManifestValidator from '@/components/apps/ManifestValidator';
import { mayFetchManifests } from '@/lib/apps/install-rule';
import Button from '@/components/ui/Button';
import InternalAppPage from '@/components/apps/InternalAppPage';
import { KIND_LABEL, switchStatus } from '@/lib/apps/labels';
import { resolveFeature } from '@/lib/firm/features';
import { getServiceDbForFirm } from '@/lib/tenancy/service-db';
import PageHeader from '@/components/ui/PageHeader';
import SectionCard from '@/components/ui/SectionCard';
import EmptyState from '@/components/ui/EmptyState';
import { StatusPill } from '@/components/ui/primitives';
import AppCardActions from '@/components/apps/AppCardActions';
import { ConsentDocumentView } from '@/components/apps/ConsentSheet';

// What is installed is read fresh: the dashboard's 30-second snapshot would offer
// to install an app a partner just installed.
export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  if (isInternalAppId(id)) return { title: 'Your firm’s app' };
  if (isConnectedAppId(id)) return { title: 'Connected app' };
  return { title: appById(id)?.name ?? 'App' };
}

const ACTION_TEXT: Record<string, string> = {
  install: 'Installed', approve: 'Approved and installed', request: 'Asked a partner to install',
  decline: 'Declined the request', withdraw: 'Withdrew the request', reconsent: 'Approved again',
  grant_disclosure: 'Allowed an optional disclosure', uninstall: 'Removed', grandfathered: 'Carried over when installs began',
  provisioned: 'Installed when the firm was set up', narrow: 'Narrowed', suspend: 'Suspended', unsuspend: 'Resumed',
};

const formatWhen = (iso: string) =>
  new Date(iso).toLocaleString('en-PH', { timeZone: 'Asia/Manila', dateStyle: 'medium', timeStyle: 'short' });

export default async function AppPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await requireRouteAccess(`/dashboard/apps/${id}`);
  if (isInternalAppId(id)) return <InternalAppPage session={session} appId={id} />;
  if (isConnectedAppId(id)) return <ConnectedAppPage session={session} appId={id} />;
  const app = appById(id);
  if (!app) notFound();

  const unit = installUnit(app.id);
  const facts = isSwitchable(app) ? await loadAppChangeFacts(session.firmId, app.id) : null;
  const document = facts?.document ?? consentDocument([app]);
  const [history, reconsent, state, internalApps] = await Promise.all([
    facts ? listConsents(session.firmId, unit.map((a) => a.id)) : Promise.resolve([]),
    facts ? reconsentSummary(session.firmId, facts) : Promise.resolve(null),
    app.feature ? resolveFeature(session.firmId, app.feature) : Promise.resolve(null),
    app.id === 'developer-api' ? listInternalApps(session.firmId) : Promise.resolve([]),
  ]);
  const connectedApps = app.id === 'connected-apps' && state?.available
    ? (await appsForFirm(session.firmId)).filter((a) => a.kind === 'connected')
    : [];

  let requestedByName: string | null = null;
  if (facts?.pendingRequest) {
    const { data } = await getServiceDbForFirm(session.firmId)
      .from('team').select('name').eq('person_id', facts.pendingRequest.requestedBy).maybeSingle();
    requestedByName = (data?.name as string | undefined) ?? null;
  }

  const rule = facts ? changeInput(facts, session, { kind: 'install' }, undefined, facts.pendingRequest) : null;
  const installation = facts?.installations[0] ?? null;
  const optional = facts
    ? document.disclosures
        .filter((d) => d.gate === 'call')
        .map((d) => ({
          id: d.id,
          to: d.to,
          granted: !!installation && disclosureGranted(installation, document.disclosures, d),
        }))
    : [];

  const initialState = state
    ? switchStatus(state)
    : { label: app.kind === 'system' ? 'Always on' : 'On', tone: 'emerald' as const };

  return (
    <>
      <PageHeader icon={<Blocks className="w-5 h-5" />} title={app.name} subtitle={app.description} />
      <div className="space-y-5">
        <SectionCard title="Status" icon={<ShieldCheck />}>
          <p className="mb-3 text-[12px] text-stone-500 dark:text-stone-400">{KIND_LABEL[app.kind]}</p>
          {rule && facts ? (
            <AppCardActions
              appId={app.id}
              unit={facts.unit.map((a) => a.id)}
              appName={app.name}
              facts={{
                actor: rule.actor, firm: rule.firm, app: rule.app, installation: rule.installation,
                request: rule.request, consentHashCurrent: rule.consentHashCurrent,
              }}
              initialState={initialState}
              requestedByName={requestedByName}
              detailsHref={null}
              optional={optional}
            />
          ) : (
            <StatusPill label={initialState.label} tone={initialState.tone} size="sm" />
          )}
        </SectionCard>

        {app.id === 'developer-api' && state?.available && (
          <SectionCard title="Your firm’s own apps" icon={<Code2 />} count={internalApps.length}
            actions={<Button href="/dashboard/apps/internal/new" size="sm">New internal app</Button>}>
            {internalApps.length === 0 ? (
              <EmptyState message="None yet. An internal app is software your firm runs that reads or updates its records through the API, with keys a partner approves." />
            ) : (
              <ul className="divide-y divide-stone-100 dark:divide-white/5">
                {internalApps.map((f) => (
                  <li key={f.app.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                    <Link href={`/dashboard/apps/${f.app.id}`} className="text-[14px] font-semibold text-stone-800 hover:underline dark:text-stone-100">
                      {f.app.name}
                    </Link>
                    <StatusPill
                      label={f.status === 'active' ? 'Installed' : 'Waiting for a partner'}
                      tone={f.status === 'active' ? 'emerald' : 'amber'}
                      size="sm"
                    />
                  </li>
                ))}
              </ul>
            )}
          </SectionCard>
        )}

        {app.id === 'connected-apps' && state?.available && (
          <SectionCard title="Apps from outside your firm" icon={<Plug />} count={connectedApps.length}>
            {connectedApps.length === 0 ? (
              <EmptyState message="None yet. An outside app sends a partner to Lumilex to approve it, showing what it will see and where it sends it." />
            ) : (
              <ul className="mb-4 divide-y divide-stone-100 dark:divide-white/5">
                {connectedApps.map((a) => (
                  <li key={a.id} className="py-2.5">
                    <Link href={`/dashboard/apps/${a.id}`} className="text-[14px] font-semibold text-stone-800 hover:underline dark:text-stone-100">
                      {a.name}
                    </Link>
                  </li>
                ))}
              </ul>
            )}
            {mayFetchManifests(session.user.role) && <ManifestValidator />}
          </SectionCard>
        )}

        <SectionCard title={reconsent ? 'What changed' : 'What it does with your firm’s data'} icon={<Blocks />}>
          <ConsentDocumentView document={document} reconsent={reconsent} />
        </SectionCard>

        {facts && (
          <SectionCard title="History" icon={<History />} count={history.length}>
            {history.length === 0 ? (
              <EmptyState message="Nobody has installed or asked for this app yet." />
            ) : (
              <ul className="divide-y divide-stone-100 text-[13px] dark:divide-white/5">
                {history.map((h, i) => (
                  <li key={`${h.createdAt}-${i}`} className="flex flex-wrap items-baseline justify-between gap-2 py-2">
                    <span className="text-stone-700 dark:text-stone-200">
                      {ACTION_TEXT[h.action] ?? h.action}
                      {h.actorType === 'human' && h.actorName ? ` · ${h.actorName}` : ''}
                    </span>
                    <span className="text-[12px] text-stone-500 dark:text-stone-400">{formatWhen(h.createdAt)}</span>
                  </li>
                ))}
              </ul>
            )}
          </SectionCard>
        )}
      </div>
    </>
  );
}
