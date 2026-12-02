import { notFound } from 'next/navigation';
import { Activity, Code2, History, KeyRound, ShieldCheck, Webhook } from 'lucide-react';
import type { Session } from '@/lib/session';
import { decideAppChange } from '@/lib/apps/install-rule';
import { changeInput, listConsents, loadAppChangeFacts } from '@/lib/apps/state';
import { decideKeyChange } from '@/lib/api/keys-rule';
import { listKeys, loadUsage } from '@/lib/api/keys';
import { decideWebhookChange } from '@/lib/webhooks/rules';
import { listEndpoints } from '@/lib/webhooks/endpoints';
import { getFirmConfig } from '@/lib/firm/config';
import { resolveFeature } from '@/lib/firm/features';
import { absoluteAppUrl } from '@/lib/app-url';
import { getServiceDbForFirm } from '@/lib/tenancy/service-db';
import PageHeader from '@/components/ui/PageHeader';
import SectionCard from '@/components/ui/SectionCard';
import EmptyState from '@/components/ui/EmptyState';
import AppCardActions from './AppCardActions';
import { ConsentDocumentView } from './ConsentSheet';
import ApiKeysPanel from './ApiKeysPanel';
import ApiUsageChart from './ApiUsageChart';
import InternalAppScopes from './InternalAppScopes';
import WebhooksPanel from './WebhooksPanel';

/*
 * One of the firm's own apps (docs/rfcs/0001-implementation-spec.md, D3): what
 * it was approved to do, its keys, and how much it has been used. Every
 * button is the install rule's or the key rule's answer for this person, and
 * the routes ask again.
 */

const ACTION_TEXT: Record<string, string> = {
  install: 'Installed', approve: 'Approved and installed', request: 'Asked a partner to install',
  decline: 'Declined the request', withdraw: 'Withdrew the request', reconsent: 'Approved more for it',
  uninstall: 'Removed', narrow: 'Narrowed what it may do',
};

const formatWhen = (iso: string) =>
  new Date(iso).toLocaleString('en-PH', { timeZone: 'Asia/Manila', dateStyle: 'medium', timeStyle: 'short' });

export default async function InternalAppPage({ session, appId }: { session: Session; appId: string }) {
  const api = await resolveFeature(session.firmId, 'api_access');
  if (!api.available) notFound();
  const facts = await loadAppChangeFacts(session.firmId, appId);
  if (!facts?.internal) notFound();

  const installation = facts.installations[0] ?? null;
  const rule = changeInput(facts, session, { kind: 'install' }, undefined, facts.pendingRequest);
  const keyRule = (action: 'create' | 'list' | 'revoke') =>
    installation
      ? decideKeyChange({
          action,
          actor: { role: session.user.role, active: true },
          firm: facts.firm,
          installation: { kind: 'internal', status: installation.status },
        }).ok
      : false;
  const canList = keyRule('list');
  const hookRule = (action: 'list' | 'create' | 'change') =>
    installation
      ? decideWebhookChange({
          action,
          actor: { role: session.user.role, active: true },
          firm: facts.firm,
          installation: { kind: 'internal', status: installation.status },
        }).ok
      : false;
  const canListHooks = hookRule('list');

  const [firm, history, keys, hooks] = await Promise.all([
    getFirmConfig(session.firmId),
    listConsents(session.firmId, [appId]),
    canList && installation ? listKeys(session.firmId, installation.id) : Promise.resolve([]),
    canListHooks && installation ? listEndpoints(session.firmId, installation.id) : Promise.resolve([]),
  ]);
  const usage = canList ? await loadUsage(session.firmId, keys.map((k) => k.id)) : [];

  let requestedByName: string | null = null;
  if (facts.pendingRequest) {
    const { data } = await getServiceDbForFirm(session.firmId)
      .from('team').select('name').eq('person_id', facts.pendingRequest.requestedBy).maybeSingle();
    requestedByName = (data?.name as string | undefined) ?? null;
  }

  const ask = (kind: 'narrow' | 'reconsent') =>
    decideAppChange({ ...changeInput(facts, session, { kind }, facts.consentHash), installation: { status: facts.status } }).ok;

  const status = facts.status === 'active'
    ? { label: 'Installed', tone: 'emerald' as const }
    : facts.pendingRequest
      ? { label: 'Waiting for a partner', tone: 'amber' as const }
      : { label: 'Off', tone: 'muted' as const };

  return (
    <>
      <PageHeader icon={<Code2 className="w-5 h-5" />} title={facts.app.name} subtitle={facts.app.description} />
      <div className="space-y-5">
        <SectionCard title="Status" icon={<ShieldCheck />}>
          <p className="mb-3 text-[12px] text-stone-500 dark:text-stone-400">Your firm’s own app</p>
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

        {installation && (
          <SectionCard title="What it may read and change" icon={<ShieldCheck />}>
            <InternalAppScopes
              installationId={installation.id}
              spec={facts.internal.spec}
              canNarrow={ask('narrow')}
              canWiden={ask('reconsent')}
              firmName={firm.name}
            />
          </SectionCard>
        )}

        {installation && canList && (
          <SectionCard title="Keys" icon={<KeyRound />} count={keys.filter((k) => !k.revokedAt).length}>
            <ApiKeysPanel
              installationId={installation.id}
              initialKeys={keys}
              canCreate={keyRule('create')}
              canRevoke={keyRule('revoke')}
              apiBase={absoluteAppUrl('/api/v1')}
            />
          </SectionCard>
        )}

        {installation && canListHooks && (
          <SectionCard title="Webhooks" icon={<Webhook />} count={hooks.filter((h) => h.active).length}>
            <WebhooksPanel
              installationId={installation.id}
              initialEndpoints={hooks}
              approvedHosts={facts.internal.spec.webhookHosts}
              approvedEvents={facts.internal.spec.eventTypes}
              canManage={hookRule('change')}
              canCreate={hookRule('create')}
            />
          </SectionCard>
        )}

        {installation && canList && (
          <SectionCard title="Use over the last week" icon={<Activity />}>
            {usage.length === 0 ? <EmptyState message="No calls yet." /> : <ApiUsageChart buckets={usage} />}
          </SectionCard>
        )}

        <SectionCard title="What a partner approved" icon={<Code2 />}>
          <ConsentDocumentView document={facts.document} />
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
