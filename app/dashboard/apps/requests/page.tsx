import type { Metadata } from 'next';
import Link from 'next/link';
import { Inbox } from 'lucide-react';
import { requireRouteAccess } from '@/lib/nav/guard';
import { appById } from '@/lib/apps/registry';
import { decideAppChange } from '@/lib/apps/install-rule';
import { changeInput, listRequests, resolveAppStates, type AppRequestRow } from '@/lib/apps/state';
import { getServiceDbForFirm } from '@/lib/tenancy/service-db';
import PageHeader from '@/components/ui/PageHeader';
import SectionCard from '@/components/ui/SectionCard';
import EmptyState from '@/components/ui/EmptyState';
import { StatusPill } from '@/components/ui/primitives';
import type { PillTone } from '@/components/ui/tone';
import AppCardActions from '@/components/apps/AppCardActions';

// What is installed is read fresh: the dashboard's 30-second snapshot would offer
// to install an app a partner just installed.
export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: 'App requests' };

const DECIDED: Record<AppRequestRow['status'], { label: string; tone: PillTone }> = {
  pending: { label: 'Waiting', tone: 'amber' },
  approved: { label: 'Approved', tone: 'emerald' },
  declined: { label: 'Declined', tone: 'rose' },
  withdrawn: { label: 'Withdrawn', tone: 'muted' },
  superseded: { label: 'Replaced', tone: 'muted' },
};

const formatWhen = (iso: string) =>
  new Date(iso).toLocaleString('en-PH', { timeZone: 'Asia/Manila', dateStyle: 'medium', timeStyle: 'short' });

/*
 * Requests to install an app. A partner (or, in a firm with no active partner,
 * any lawyer) sees every request and decides it; whoever asked sees their own
 * and can withdraw it. Who decides is the install rule's answer, never a list
 * of roles kept here.
 */
export default async function AppRequestsPage() {
  const session = await requireRouteAccess('/dashboard/apps/requests');
  const [requests, states] = await Promise.all([listRequests(session.firmId), resolveAppStates(session.firmId)]);

  const visible = requests.filter((r) => {
    if (r.requestedBy === session.user.notionUserId) return true;
    const facts = states.get(r.appId);
    if (!facts) return false;
    const asIfPending = { ...r, status: 'pending' as const };
    return decideAppChange({
      ...changeInput(facts, session, { kind: 'decline', requestId: r.id }, undefined, asIfPending),
      installation: { status: 'none' },
    }).ok;
  });

  const people = [...new Set(visible.flatMap((r) => [r.requestedBy, r.decidedBy]).filter((id): id is string => !!id))];
  const { data: team } = people.length
    ? await getServiceDbForFirm(session.firmId).from('team').select('person_id, name').in('person_id', people)
    : { data: [] };
  const name = new Map(((team ?? []) as { person_id: string; name: string }[]).map((t) => [t.person_id, t.name]));

  const pending = visible.filter((r) => r.status === 'pending');
  const decided = visible.filter((r) => r.status !== 'pending');

  const row = (r: AppRequestRow) => {
    const facts = states.get(r.appId);
    const appName = facts?.app.name ?? appById(r.appId)?.name ?? r.appId;
    const rule = facts ? changeInput(facts, session, { kind: 'install' }, undefined, r) : null;
    return (
      <li key={r.id} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <Link href={`/dashboard/apps/${r.appId}`} className="text-[14px] font-semibold text-stone-800 hover:underline dark:text-stone-100">
            {appName}
          </Link>
          <p className="text-[12px] text-stone-500 dark:text-stone-400">
            Asked by {name.get(r.requestedBy) ?? 'someone'} · {formatWhen(r.requestedAt)}
            {r.decidedAt && r.status !== 'pending' && ` · ${DECIDED[r.status].label.toLowerCase()} ${r.decidedBy ? `by ${name.get(r.decidedBy) ?? 'someone'} ` : ''}${formatWhen(r.decidedAt)}`}
          </p>
          {r.note && <p className="mt-1 text-[13px] text-stone-600 dark:text-stone-300">“{r.note}”</p>}
          {r.decisionNote && <p className="mt-1 text-[13px] text-stone-600 dark:text-stone-300">Reply: “{r.decisionNote}”</p>}
        </div>
        <div className="shrink-0">
          {r.status === 'pending' && rule && facts ? (
            <AppCardActions
              appId={r.appId}
              unit={facts.unit.map((a) => a.id)}
              appName={appName}
              facts={{
                actor: rule.actor, firm: rule.firm, app: rule.app, installation: rule.installation,
                request: rule.request, consentHashCurrent: rule.consentHashCurrent,
              }}
              initialState={DECIDED.pending}
              requestedByName={null}
              detailsHref={null}
              requestOnly
            />
          ) : (
            <StatusPill label={DECIDED[r.status].label} tone={DECIDED[r.status].tone} size="sm" />
          )}
        </div>
      </li>
    );
  };

  return (
    <>
      <PageHeader
        icon={<Inbox className="w-5 h-5" />}
        title="App requests"
        subtitle="Requests to install an app. A partner reads what the app does with the firm’s data and approves or declines."
      />
      <div className="space-y-5">
        <SectionCard title="Waiting" icon={<Inbox />} count={pending.length}>
          {pending.length === 0 ? (
            <EmptyState message="No requests are waiting." />
          ) : (
            <ul className="divide-y divide-stone-100 dark:divide-white/5">{pending.map(row)}</ul>
          )}
        </SectionCard>
        {decided.length > 0 && (
          <SectionCard title="Decided" icon={<Inbox />} count={decided.length}>
            <ul className="divide-y divide-stone-100 dark:divide-white/5">{decided.map(row)}</ul>
          </SectionCard>
        )}
      </div>
    </>
  );
}
