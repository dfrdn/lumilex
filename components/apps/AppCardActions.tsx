'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { toast } from 'sonner';
import Button from '@/components/ui/Button';
import ConfirmDialog from '@/components/ui/ConfirmDialog';
import { StatusPill } from '@/components/ui/primitives';
import type { PillTone } from '@/components/ui/tone';
import { decideAppChange, type AppChange, type AppChangeInput, type InstallationStatus } from '@/lib/apps/install-rule';
import ConsentSheet, { type ConsentMode } from './ConsentSheet';

/*
 * The buttons on an app's card and page. They show only what the install rule
 * (lib/apps/install-rule.ts, pure) allows this person now, asked again here
 * after each change so the card follows without a refresh. The server asks
 * the same rule again before it writes anything.
 */

export type AppRuleFacts = Omit<AppChangeInput, 'change' | 'consentHashShown'>;

export interface AppCardState {
  label: string;
  tone: PillTone;
  hint?: string;
}

/** Apps that share a switch install together; one card's change is every card's in the unit. */
const UNIT_EVENT = 'lumilex:app-unit-change';
interface UnitChange { unit: string[]; from: string; effect: string; id: string }

const LOCAL_STATE: Record<InstallationStatus, AppCardState> = {
  none: { label: 'Off', tone: 'muted' },
  removed: { label: 'Off', tone: 'muted' },
  active: { label: 'Installed', tone: 'emerald' },
  needs_reconsent: { label: 'Needs approval', tone: 'amber' },
  suspended: { label: 'Suspended', tone: 'rose' },
};

export default function AppCardActions({
  appId,
  unit = [appId],
  appName,
  facts,
  initialState,
  requestedByName,
  detailsHref,
  optional = [],
  requestOnly = false,
}: {
  appId: string;
  /** Every app this install covers (lib/apps/install-unit.ts). */
  unit?: string[];
  appName: string;
  facts: AppRuleFacts;
  /** The server's own reading of the app's state, shown until something changes here. */
  initialState: AppCardState;
  requestedByName: string | null;
  detailsHref: string | null;
  /** Its optional, call-gated disclosures, and whether each is allowed. */
  optional?: { id: string; to: string; granted: boolean }[];
  /** Only the request's own buttons: approve, decline, withdraw (the request queue). */
  requestOnly?: boolean;
}) {
  const [status, setStatus] = useState<InstallationStatus>(facts.installation.status);
  const [request, setRequest] = useState(facts.request ?? null);
  const [requester, setRequester] = useState(requestedByName);
  const [changed, setChanged] = useState(false);
  const [sheet, setSheet] = useState<ConsentMode | null>(null);
  const [confirm, setConfirm] = useState<'uninstall' | 'decline' | 'withdraw' | null>(null);
  const [busy, setBusy] = useState(false);
  const [granting, setGranting] = useState<string | null>(null);
  const [granted, setGranted] = useState(() => new Set(optional.filter((o) => o.granted).map((o) => o.id)));

  const can = (change: AppChange) =>
    decideAppChange({
      ...facts,
      change,
      installation: { status },
      request: request ?? undefined,
      consentHashShown: facts.consentHashCurrent,
    }).ok;

  const pending = request?.status === 'pending' ? request : null;
  const show = {
    install: !requestOnly && can({ kind: 'install' }),
    request: !requestOnly && !pending && can({ kind: 'request' }),
    reconsent: !requestOnly && can({ kind: 'reconsent' }),
    uninstall: !requestOnly && can({ kind: 'uninstall' }),
    approve: !!pending && can({ kind: 'approve', requestId: pending.id }),
    decline: !!pending && can({ kind: 'decline', requestId: pending.id }),
    withdraw: !!pending && can({ kind: 'withdraw', requestId: pending.id }),
  };

  const state = changed ? LOCAL_STATE[status] : initialState;

  useEffect(() => {
    const onChange = (e: Event) => {
      const change = (e as CustomEvent<UnitChange>).detail;
      if (change.from !== appId && change.unit.includes(appId)) apply(change.effect, change.id, false);
    };
    window.addEventListener(UNIT_EVENT, onChange);
    return () => window.removeEventListener(UNIT_EVENT, onChange);
  });

  function done(effect: string, id: string) {
    setSheet(null);
    setConfirm(null);
    apply(effect, id, true);
    window.dispatchEvent(new CustomEvent<UnitChange>(UNIT_EVENT, { detail: { unit, from: appId, effect, id } }));
  }

  function apply(effect: string, id: string, announce: boolean) {
    const say = (msg: string) => { if (announce) toast.success(msg); };
    setChanged(true);
    switch (effect) {
      case 'install':
      case 'approve':
      case 'reconsent':
        setStatus('active');
        setRequest(null);
        say(`${appName} is installed`);
        break;
      case 'request':
        setRequest({ id, status: 'pending', requestedBy: facts.actor.personId });
        setRequester('you');
        say('Sent to the partners to approve');
        break;
      case 'decline':
      case 'withdraw':
        setRequest(null);
        say(effect === 'decline' ? 'Request declined' : 'Request withdrawn');
        break;
      case 'uninstall':
        setStatus('none');
        say(`${appName} is removed`);
        break;
      case 'grant_disclosure':
        if (granting) setGranted((prev) => new Set(prev).add(granting));
        setGranting(null);
        say('Allowed');
        break;
    }
  }

  async function simple(kind: 'uninstall' | 'decline' | 'withdraw') {
    setBusy(true);
    try {
      const res = kind === 'uninstall'
        ? await fetch(`/api/apps/${appId}/uninstall`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ confirm: true }),
          })
        : kind === 'decline'
          ? await fetch(`/api/apps/requests/${pending!.id}/decline`, {
              method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({}),
            })
          : await fetch(`/api/apps/requests/${pending!.id}`, { method: 'DELETE' });
      const json = await res.json();
      if (!res.ok) throw new Error(json.message ?? json.error ?? 'Failed');
      done(json.effect, json.id);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <StatusPill label={state.label} tone={state.tone} hint={state.hint} size="sm" />
        {pending && (
          <span className="text-[11px] text-stone-500 dark:text-stone-400">
            Requested by {requester ?? 'someone'}
          </span>
        )}
      </div>
      {!changed && state.hint && <p className="text-[12px] text-stone-500 dark:text-stone-400">{state.hint}.</p>}

      <div className="flex flex-wrap items-center gap-2">
        {show.install && <Button size="sm" onClick={() => setSheet('install')}>Install</Button>}
        {show.reconsent && <Button size="sm" onClick={() => setSheet('reconsent')}>Review and approve</Button>}
        {show.approve && <Button size="sm" onClick={() => setSheet('approve')}>Review request</Button>}
        {show.request && <Button size="sm" variant="outline" onClick={() => setSheet('request')}>Ask a partner to install</Button>}
        {show.decline && <Button size="sm" variant="ghost" onClick={() => setConfirm('decline')}>Decline</Button>}
        {show.withdraw && <Button size="sm" variant="ghost" onClick={() => setConfirm('withdraw')}>Withdraw request</Button>}
        {show.uninstall && <Button size="sm" variant="ghostDanger" onClick={() => setConfirm('uninstall')}>Remove</Button>}
        {optional
          .filter(() => !requestOnly)
          .filter((o) => !granted.has(o.id) && can({ kind: 'grant_disclosure', disclosureId: o.id }))
          .map((o) => (
            <Button key={o.id} size="sm" variant="outline" onClick={() => { setGranting(o.id); setSheet('grant'); }}>
              Allow sending to {o.to}
            </Button>
          ))}
        {detailsHref && (
          <Link href={detailsHref} className="text-[12px] text-navy-700 hover:underline dark:text-navy-200">
            Details →
          </Link>
        )}
      </div>

      {sheet && (
        <ConsentSheet
          open
          onClose={() => setSheet(null)}
          onDone={({ effect, id }) => done(effect, id)}
          appId={appId}
          appName={appName}
          mode={sheet}
          requestId={pending?.id}
          disclosureId={granting ?? undefined}
        />
      )}

      <ConfirmDialog
        open={confirm !== null}
        onCancel={() => setConfirm(null)}
        onConfirm={() => confirm && simple(confirm)}
        loading={busy}
        variant={confirm === 'uninstall' ? 'danger' : 'navy'}
        title={
          confirm === 'uninstall' ? `Remove ${appName}?` : confirm === 'decline' ? 'Decline this request?' : 'Withdraw your request?'
        }
        message={
          confirm === 'uninstall'
            ? `Removing it stops it at once, for everyone in the firm${unit.length > 1 ? ', with the other apps on the same switch' : ''}. Your records stay. What it already sent stays with the recipient under their terms.`
            : confirm === 'decline'
              ? 'The person who asked is told it was declined.'
              : 'The partners will no longer see it.'
        }
        confirmLabel={confirm === 'uninstall' ? 'Remove' : confirm === 'decline' ? 'Decline' : 'Withdraw'}
      />
    </div>
  );
}
