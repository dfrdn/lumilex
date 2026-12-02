'use client';

import { useState } from 'react';
import { toast } from 'sonner';
import { Webhook } from 'lucide-react';
import Button from '@/components/ui/Button';
import Modal from '@/components/ui/Modal';
import ConfirmDialog from '@/components/ui/ConfirmDialog';
import EmptyState from '@/components/ui/EmptyState';
import { MetaChip, StatusPill } from '@/components/ui/primitives';
import type { PillTone } from '@/components/ui/tone';
import { EVENT_CATALOG, isEventType } from '@/lib/events/catalog';
import type { WebhookDeliveryRow, WebhookEndpointRow } from '@/lib/webhooks/endpoints';

/*
 * One of the firm's own apps' webhooks: where it is told about what happens,
 * and how each delivery went. An endpoint can only be on a host a partner
 * approved for the app, and send only the events approved for it; asking for
 * more is a change to what the app may do, made above. The signing secret is
 * shown once, when it is made or replaced.
 */

const DELIVERY_TEXT: Record<string, { label: string; tone: PillTone; help?: string }> = {
  pending: { label: 'Queued', tone: 'neutral' },
  delivering: { label: 'Sending', tone: 'blue' },
  succeeded: { label: 'Delivered', tone: 'emerald' },
  failed: { label: 'Failed, will retry', tone: 'amber' },
  dead: { label: 'Gave up', tone: 'rose', help: 'Every retry failed, or the test did. Send it again once the receiving system is fixed.' },
  filtered: {
    label: 'Not sent', tone: 'muted',
    help: 'The app could not read the record, or is no longer approved for this event, so it was not told.',
  },
  blocked_target: {
    label: 'Blocked', tone: 'rose',
    help: 'The address is no longer one approved for this app, or it led to a private network, which Lumilex never sends to.',
  },
};

const formatWhen = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString('en-PH', { timeZone: 'Asia/Manila', dateStyle: 'medium', timeStyle: 'short' }) : '—';

const eventLabel = (t: string) => (isEventType(t) ? EVENT_CATALOG[t].summary : t === 'ping' ? 'Test ping' : t);

export default function WebhooksPanel({
  installationId,
  initialEndpoints,
  approvedHosts,
  approvedEvents,
  canManage,
  canCreate,
}: {
  installationId: string;
  initialEndpoints: WebhookEndpointRow[];
  approvedHosts: string[];
  approvedEvents: string[];
  canManage: boolean;
  canCreate: boolean;
}) {
  const [endpoints, setEndpoints] = useState(initialEndpoints);
  const [creating, setCreating] = useState(false);
  const [url, setUrl] = useState('');
  const [events, setEvents] = useState<string[]>([]);
  const [description, setDescription] = useState('');
  const [secret, setSecret] = useState<{ title: string; value: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [removing, setRemoving] = useState<WebhookEndpointRow | null>(null);
  const [rotating, setRotating] = useState<WebhookEndpointRow | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [log, setLog] = useState<Record<string, { rows: WebhookDeliveryRow[]; next: number | null }>>({});

  const base = `/api/apps/installations/${installationId}`;
  const fail = (json: Record<string, unknown>, fallback: string) =>
    toast.error((json.message as string) ?? (Array.isArray(json.details) ? json.details.join('; ') : (json.error as string)) ?? fallback);

  const replace = (e: WebhookEndpointRow) => setEndpoints((prev) => prev.map((x) => (x.id === e.id ? e : x)));

  async function create() {
    setBusy('create');
    try {
      const res = await fetch(`${base}/webhooks`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: url.trim(), events, description: description.trim() || undefined }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) return fail(json, 'Could not add the endpoint');
      setEndpoints((prev) => [...prev, json.endpoint as WebhookEndpointRow]);
      setCreating(false);
      setSecret({ title: 'Copy the signing secret now', value: json.secret as string });
    } finally {
      setBusy(null);
    }
  }

  async function patch(e: WebhookEndpointRow, body: Record<string, unknown>, done: string) {
    setBusy(e.id);
    try {
      const res = await fetch(`${base}/webhooks/${e.id}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) return fail(json, 'Could not change the endpoint');
      replace(json.endpoint as WebhookEndpointRow);
      toast.success(done);
    } finally {
      setBusy(null);
    }
  }

  async function remove() {
    if (!removing) return;
    setBusy(removing.id);
    try {
      const res = await fetch(`${base}/webhooks/${removing.id}`, { method: 'DELETE' });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) return fail(json, 'Could not remove the endpoint');
      setEndpoints((prev) => prev.filter((x) => x.id !== removing.id));
      setRemoving(null);
      toast.success('Removed. Nothing more is sent to it.');
    } finally {
      setBusy(null);
    }
  }

  async function rotate(overlap: boolean) {
    if (!rotating) return;
    setBusy(rotating.id);
    try {
      const res = await fetch(`${base}/webhooks/${rotating.id}/rotate`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ overlap }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) return fail(json, 'Could not replace the secret');
      setRotating(null);
      setSecret({ title: 'Copy the new signing secret now', value: json.secret as string });
    } finally {
      setBusy(null);
    }
  }

  async function loadLog(e: WebhookEndpointRow, before?: number) {
    const res = await fetch(`${base}/webhooks/${e.id}/deliveries${before ? `?before=${before}` : ''}`);
    const json = await res.json().catch(() => ({}));
    if (!res.ok) return fail(json, 'Could not load the deliveries');
    setLog((prev) => ({
      ...prev,
      [e.id]: {
        rows: [...(before ? prev[e.id]?.rows ?? [] : []), ...(json.deliveries as WebhookDeliveryRow[])],
        next: typeof json.next === 'number' ? json.next : null,
      },
    }));
  }

  async function test(e: WebhookEndpointRow) {
    setBusy(e.id);
    try {
      const res = await fetch(`${base}/webhooks/${e.id}/test`, { method: 'POST' });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) return fail(json, 'Could not send the test');
      const d = json.delivery as WebhookDeliveryRow;
      if (d.status === 'succeeded') toast.success(`Delivered: it answered ${d.lastStatusCode}.`);
      else toast.error(`${DELIVERY_TEXT[d.status]?.label ?? d.status}: ${d.lastError ?? 'no answer'}`);
      if (log[e.id]) setLog((prev) => ({ ...prev, [e.id]: { ...prev[e.id], rows: [d, ...prev[e.id].rows] } }));
      else void loadLog(e);
      setOpen(e.id);
    } finally {
      setBusy(null);
    }
  }

  async function redeliver(e: WebhookEndpointRow, d: WebhookDeliveryRow) {
    setBusy(d.id);
    try {
      const res = await fetch(`${base}/deliveries/${d.id}/redeliver`, { method: 'POST' });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) return fail(json, 'Could not queue it again');
      const queued = json.delivery as WebhookDeliveryRow;
      setLog((prev) => ({ ...prev, [e.id]: { ...prev[e.id], rows: prev[e.id].rows.map((r) => (r.id === d.id ? queued : r)) } }));
      toast.success('Queued. It goes out within a minute.');
    } finally {
      setBusy(null);
    }
  }

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      toast.success('Copied');
    } catch {
      toast.error('Could not copy. Select the secret and copy it yourself.');
    }
  }

  const field =
    'w-full rounded-lg border border-stone-200 bg-white px-3 py-2 text-sm text-stone-800 dark:border-white/10 dark:bg-white/5 dark:text-stone-100';

  return (
    <div className="space-y-3">
      <p className="text-[12px] text-stone-500 dark:text-stone-400">
        {approvedHosts.length === 0
          ? 'No address is approved for this app yet. Add one under what it may do, and a partner approves it.'
          : `It may send to ${approvedHosts.join(', ')} and their subdomains. It is told only about records it can read.`}
      </p>

      {canCreate && approvedHosts.length > 0 && approvedEvents.length > 0 && (
        <div>
          <Button size="sm" onClick={() => { setCreating(true); setUrl(`https://${approvedHosts[0]}/`); setEvents([]); setDescription(''); }}>
            New endpoint
          </Button>
        </div>
      )}

      {endpoints.length === 0 ? (
        <EmptyState message="No webhooks. A webhook tells your firm’s own system when something happens, as it happens." />
      ) : (
        <ul className="divide-y divide-stone-100 dark:divide-white/5">
          {endpoints.map((e) => {
            const entries = log[e.id];
            return (
              <li key={e.id} className="space-y-2 py-3">
                <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0 space-y-1">
                    <p className="break-all font-mono text-[13px] text-stone-800 dark:text-stone-100">{e.url}</p>
                    {e.description && <p className="text-[12px] text-stone-500 dark:text-stone-400">{e.description}</p>}
                    <div className="flex flex-wrap gap-1">
                      {e.events.map((t) => <MetaChip key={t} mono>{t}</MetaChip>)}
                    </div>
                    <p className="text-[12px] text-stone-500 dark:text-stone-400">
                      Last delivered {formatWhen(e.lastSuccessAt)}
                      {e.failingSince ? ` · failing since ${formatWhen(e.failingSince)}` : ''}
                    </p>
                    {!e.active && e.disabledReason && <p className="text-[12px] text-rose-600 dark:text-rose-400">{e.disabledReason}</p>}
                  </div>
                  <div className="flex shrink-0 flex-wrap items-center gap-2">
                    <StatusPill label={e.active ? 'On' : 'Switched off'} tone={e.active ? 'emerald' : 'muted'} size="sm" />
                    {canManage && e.active && <Button size="sm" variant="outline" disabled={busy === e.id} onClick={() => test(e)}>Send test</Button>}
                    {canManage && (
                      <Button size="sm" variant="outline" disabled={busy === e.id}
                        onClick={() => patch(e, { active: !e.active }, e.active ? 'Switched off.' : 'Switched on.')}>
                        {e.active ? 'Switch off' : 'Switch on'}
                      </Button>
                    )}
                    {canManage && <Button size="sm" variant="ghost" onClick={() => setRotating(e)}>New secret</Button>}
                    {canManage && <Button size="sm" variant="ghostDanger" onClick={() => setRemoving(e)}>Remove</Button>}
                  </div>
                </div>

                <button
                  type="button"
                  className="text-[12px] font-semibold text-stone-600 hover:underline dark:text-stone-300"
                  onClick={() => {
                    const next = open === e.id ? null : e.id;
                    setOpen(next);
                    if (next && !entries) void loadLog(e);
                  }}
                >
                  {open === e.id ? 'Hide deliveries' : 'Deliveries'}
                </button>

                {open === e.id && (
                  <div className="rounded-lg border border-stone-100 dark:border-white/5">
                    {!entries ? (
                      <p className="px-3 py-2 text-[12px] text-stone-500">Loading…</p>
                    ) : entries.rows.length === 0 ? (
                      <p className="px-3 py-2 text-[12px] text-stone-500">{entries.next == null ? 'Nothing sent yet.' : 'Nothing recent you can see.'}</p>
                    ) : (
                      <ul className="divide-y divide-stone-100 text-[12px] dark:divide-white/5">
                        {entries.rows.map((d) => {
                          const s = DELIVERY_TEXT[d.status] ?? { label: d.status, tone: 'neutral' as PillTone };
                          return (
                            <li key={d.id} className="flex flex-col gap-1 px-3 py-2 sm:flex-row sm:items-center sm:justify-between">
                              <div className="min-w-0 space-y-0.5">
                                <p className="text-stone-700 dark:text-stone-200">{eventLabel(d.eventType)}</p>
                                <p className="text-stone-500 dark:text-stone-400">
                                  {formatWhen(d.lastAttemptAt ?? d.createdAt)} · attempt {d.attempt}
                                  {d.lastStatusCode ? ` · answered ${d.lastStatusCode}` : ''}
                                  {d.lastError ? ` · ${d.lastError}` : ''}
                                </p>
                                {s.help && <p className="text-stone-400 dark:text-stone-500">{s.help}</p>}
                              </div>
                              <div className="flex shrink-0 items-center gap-2">
                                <StatusPill label={s.label} tone={s.tone} size="sm" />
                                {canManage && d.status !== 'pending' && d.status !== 'delivering' && (
                                  <Button size="sm" variant="ghost" disabled={busy === d.id} onClick={() => redeliver(e, d)}>Send again</Button>
                                )}
                              </div>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                    {entries?.next != null && (
                      <div className="px-3 py-2">
                        <Button size="sm" variant="ghost" onClick={() => loadLog(e, entries.next!)}>Older</Button>
                      </div>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      <Modal
        open={creating}
        onClose={() => setCreating(false)}
        dismissible={busy !== 'create'}
        icon={<Webhook className="h-4 w-4" />}
        title="New endpoint"
        footer={
          <>
            <Button variant="ghost" onClick={() => setCreating(false)} disabled={busy === 'create'}>Cancel</Button>
            <Button onClick={create} disabled={busy === 'create' || !url.trim() || events.length === 0}>
              {busy === 'create' ? 'Adding…' : 'Add endpoint'}
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <div>
            <label className="mb-1 block text-[12px] font-semibold text-stone-600 dark:text-stone-300" htmlFor="webhook-url">Address</label>
            <input id="webhook-url" className={`${field} font-mono`} maxLength={2000} value={url} onChange={(ev) => setUrl(ev.target.value)} />
            <p className="mt-1 text-[12px] text-stone-500 dark:text-stone-400">https only, on {approvedHosts.join(', ')} or a subdomain.</p>
          </div>
          <div>
            <label className="mb-1 block text-[12px] font-semibold text-stone-600 dark:text-stone-300" htmlFor="webhook-description">What it is for</label>
            <input id="webhook-description" className={field} maxLength={200} value={description} onChange={(ev) => setDescription(ev.target.value)}
              placeholder="Docketing system" />
          </div>
          <fieldset>
            <legend className="mb-1 block text-[12px] font-semibold text-stone-600 dark:text-stone-300">Tell it when</legend>
            <div className="space-y-1.5">
              {approvedEvents.map((t) => (
                <label key={t} className="flex items-start gap-2 text-[13px] text-stone-700 dark:text-stone-200">
                  <input type="checkbox" className="mt-0.5" checked={events.includes(t)}
                    onChange={(ev) => setEvents((prev) => (ev.target.checked ? [...prev, t] : prev.filter((x) => x !== t)))} />
                  <span>{eventLabel(t)} <span className="font-mono text-[11px] text-stone-400">{t}</span></span>
                </label>
              ))}
            </div>
          </fieldset>
        </div>
      </Modal>

      <Modal
        open={secret !== null}
        onClose={() => setSecret(null)}
        icon={<Webhook className="h-4 w-4" />}
        title={secret?.title ?? ''}
        description="It is shown this once. Your system uses it to check that each delivery came from Lumilex."
        footer={<Button onClick={() => setSecret(null)}>I’ve stored it</Button>}
      >
        {secret && (
          <div className="flex items-start gap-2">
            <code className="block flex-1 break-all rounded-lg bg-stone-100 px-3 py-2 font-mono text-[12px] text-stone-800 dark:bg-white/5 dark:text-stone-100">
              {secret.value}
            </code>
            <Button size="sm" variant="outline" onClick={() => copy(secret.value)}>Copy</Button>
          </div>
        )}
      </Modal>

      <Modal
        open={rotating !== null}
        onClose={() => setRotating(null)}
        dismissible={busy !== rotating?.id}
        icon={<Webhook className="h-4 w-4" />}
        title="Replace the signing secret"
        description="Keep the old one signing for a day while your system switches over, or stop it now if it may have leaked."
        footer={
          <>
            <Button variant="ghost" onClick={() => rotate(false)} disabled={busy === rotating?.id}>Stop the old one now</Button>
            <Button onClick={() => rotate(true)} disabled={busy === rotating?.id}>Keep both for a day</Button>
          </>
        }
      >
        <p className="text-[13px] text-stone-600 dark:text-stone-300">{rotating?.url}</p>
      </Modal>

      <ConfirmDialog
        open={removing !== null}
        onCancel={() => setRemoving(null)}
        onConfirm={remove}
        loading={busy === removing?.id}
        variant="danger"
        title="Remove this endpoint?"
        message="Nothing more is sent to it, and its delivery log goes with it."
        confirmLabel="Remove"
      />
    </div>
  );
}
