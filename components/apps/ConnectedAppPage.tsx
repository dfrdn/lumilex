import { notFound } from 'next/navigation';
import { Bot, History, Plug, ShieldCheck, UserCheck, Webhook } from 'lucide-react';
import type { Session } from '@/lib/session';
import { changeInput, listConsents, loadAppChangeFacts, reconsentSummary } from '@/lib/apps/state';
import { decideWebhookChange } from '@/lib/webhooks/rules';
import { listEndpoints } from '@/lib/webhooks/endpoints';
import { findOwnGrant } from '@/lib/apps/delegates';
import { connectedIconUrls } from '@/lib/apps/connected';
import { resolveFeature } from '@/lib/firm/features';
import { getServiceDbForFirm } from '@/lib/tenancy/service-db';
import PageHeader from '@/components/ui/PageHeader';
import SectionCard from '@/components/ui/SectionCard';
import EmptyState from '@/components/ui/EmptyState';
import AppCardActions from './AppCardActions';
import { ConsentDocumentView } from './ConsentSheet';
import WebhooksPanel from './WebhooksPanel';
import MyAppGrant from './MyAppGrant';
import AppAgentSwitches from './AppAgentSwitches';
import { listInstallationAgents } from '@/lib/agents/app-agents';
import { maySwitchAgents } from '@/lib/agents/autonomy';
import VerifiedMark from './VerifiedMark';

/*
 * One app from outside the firm (docs/rfcs/0001-implementation-spec.md, G3):
 * who made it and where it lives, what a partner approved, what it now asks
 * for if that changed, the person's own grant, its webhooks and its history.
 * Every button is the install rule's or the webhook rule's answer for this
 * person, and the routes ask again.
 */

const ACTION_TEXT: Record<string, string> = {
  install: 'Installed', approve: 'Approved and installed', request: 'Asked a partner to install',
  decline: 'Declined the request', withdraw: 'Withdrew the request', reconsent: 'Approved what it asks for now',
  uninstall: 'Removed', narrow: 'Asked for less, so its access shrank', user_grant: 'Connected it for themselves',
  user_revoke: 'Disconnected it from themselves', suspend: 'Suspended: a catalog revoked its version',
};

const formatWhen = (iso: string) =>
  new Date(iso).toLocaleString('en-PH', { timeZone: 'Asia/Manila', dateStyle: 'medium', timeStyle: 'short' });

export default async function ConnectedAppPage({ session, appId }: { session: Session; appId: string }) {
  const hub = await resolveFeature(session.firmId, 'connected_apps');
  if (!hub.available) notFound();
  const facts = await loadAppChangeFacts(session.firmId, appId);
  if (!facts?.connected) notFound();

  const installation = facts.installations[0] ?? null;
  const c = facts.connected;
  const offersDelegate = (c.approved ?? c.manifest).principal !== 'service';
  const rule = changeInput(facts, session, { kind: 'install' }, undefined, facts.pendingRequest);
  const hookRule = (action: 'list' | 'create' | 'change') =>
    installation
      ? decideWebhookChange({
          action,
          actor: { role: session.user.role, active: true },
          firm: facts.firm,
          installation: { kind: 'connected', status: installation.status },
        }).ok
      : false;
  const canListHooks = hookRule('list');

  const [history, reconsent, hooks, mine, icons, agents] = await Promise.all([
    listConsents(session.firmId, [appId]),
    reconsentSummary(session.firmId, facts),
    canListHooks && installation ? listEndpoints(session.firmId, installation.id) : Promise.resolve([]),
    installation && offersDelegate ? findOwnGrant(session.firmId, installation.id, session.user.notionUserId) : Promise.resolve(null),
    installation ? connectedIconUrls(session.firmId, [appId]) : Promise.resolve(new Map<string, string>()),
    installation ? listInstallationAgents(session.firmId, installation.id) : Promise.resolve([]),
  ]);

  let requestedByName: string | null = null;
  if (facts.pendingRequest) {
    const { data } = await getServiceDbForFirm(session.firmId)
      .from('team').select('name').eq('person_id', facts.pendingRequest.requestedBy).maybeSingle();
    requestedByName = (data?.name as string | undefined) ?? null;
  }

  const status = facts.status === 'suspended'
    ? { label: 'Suspended', tone: 'rose' as const, hint: installation?.suspendedReason ?? 'Its access is stopped' }
    : facts.status === 'needs_reconsent'
    ? { label: 'Asks for more', tone: 'amber' as const, hint: 'It keeps what was approved until a partner approves the change' }
    : facts.status === 'active'
      ? { label: 'Installed', tone: 'emerald' as const }
      : facts.pendingRequest
        ? { label: 'Waiting for a partner', tone: 'amber' as const }
        : { label: 'Not installed', tone: 'muted' as const };
  const icon = icons.get(appId);

  return (
    <>
      <PageHeader
        icon={icon
          // eslint-disable-next-line @next/next/no-img-element -- a signed URL to the firm's own copy of the icon
          ? <img src={icon} alt="" width={20} height={20} className="h-5 w-5 rounded" />
          : <Plug className="w-5 h-5" />}
        title={facts.app.name}
        subtitle={`${facts.app.description} From ${c.host}.`}
      />
      <div className="space-y-5">
        <SectionCard title="Status" icon={<ShieldCheck />}>
          <p className="mb-3 text-[12px] text-stone-500 dark:text-stone-400">
            From outside your firm · {c.host} · version {(c.approved ?? c.manifest).version}
          </p>
          <div className="mb-3"><VerifiedMark verified={installation?.verified ?? null} /></div>
          {installation?.status === 'suspended' && (
            <p className="mb-3 rounded-lg bg-rose-50 px-3 py-2 text-[13px] text-rose-800 dark:bg-rose-500/10 dark:text-rose-200">
              {installation.suspendedReason ?? 'It is suspended.'} Its access is stopped. Remove it; once its maker publishes a fixed
              version, a partner can install that.
            </p>
          )}
          <AppCardActions
            appId={appId}
            unit={[appId]}
            appName={facts.app.name}
            facts={{
              actor: rule.actor, firm: rule.firm, app: rule.app, installation: rule.installation,
              request: rule.request, consentHashCurrent: rule.consentHashCurrent,
            }}
            initialState={status}
            requestedByName={requestedByName}
            detailsHref={null}
          />
        </SectionCard>

        {installation && offersDelegate && (
          <SectionCard title="Your own connection" icon={<UserCheck />}>
            <MyAppGrant installationId={installation.id} appName={facts.app.name} initialGranted={!!mine} />
          </SectionCard>
        )}

        {installation && agents.length > 0 && (
          <SectionCard title="Its agents" icon={<Bot />} count={agents.length}>
            <p className="mb-2 text-[12px] text-stone-500 dark:text-stone-400">
              Agents only suggest: each suggestion waits on the Suggestions page for someone to accept or dismiss it, and accepting
              acts as that person. Pause one to stop new suggestions for now, or switch it off.
            </p>
            <AppAgentSwitches
              installationId={installation.id}
              initial={agents.map((a) => ({ agentId: a.agentId, name: a.name, description: a.description, autonomy: a.autonomy }))}
              canSwitch={maySwitchAgents(session.user.role, facts.firm.activePartners)}
            />
          </SectionCard>
        )}

        {installation && canListHooks && (
          <SectionCard title="Webhooks" icon={<Webhook />} count={hooks.filter((h) => h.active).length}>
            <WebhooksPanel
              installationId={installation.id}
              initialEndpoints={hooks}
              approvedHosts={installation.webhookHosts}
              approvedEvents={installation.eventTypes}
              canManage={hookRule('change')}
              canCreate={hookRule('create')}
            />
          </SectionCard>
        )}

        <SectionCard title={reconsent ? 'What it now asks for' : installation ? 'What a partner approved' : 'What it asks for'} icon={<Plug />}>
          <ConsentDocumentView document={facts.document} reconsent={reconsent} />
        </SectionCard>

        <SectionCard title="History" icon={<History />} count={history.length}>
          {history.length === 0 ? (
            <EmptyState message="Nothing yet." />
          ) : (
            <ul className="divide-y divide-stone-100 text-[13px] dark:divide-white/5">
              {history.map((h, i) => (
                <li key={`${h.createdAt}-${i}`} className="flex flex-wrap items-baseline justify-between gap-2 py-2">
                  <span className="text-stone-700 dark:text-stone-200">
                    {ACTION_TEXT[h.action] ?? h.action}
                    {h.actorName ? ` · ${h.actorName}` : ''}
                  </span>
                  <span className="text-[12px] text-stone-500 dark:text-stone-400">{formatWhen(h.createdAt)}</span>
                </li>
              ))}
            </ul>
          )}
        </SectionCard>
      </div>
    </>
  );
}
