'use client';

import { useState } from 'react';
import { toast } from 'sonner';
import { KeyRound } from 'lucide-react';
import Button from '@/components/ui/Button';
import Modal from '@/components/ui/Modal';
import ConfirmDialog from '@/components/ui/ConfirmDialog';
import EmptyState from '@/components/ui/EmptyState';
import { MetaChip, StatusPill } from '@/components/ui/primitives';
import type { ApiKeyRow } from '@/lib/api/keys';
import { DEFAULT_KEY_DAYS, ROTATION_OVERLAP_HOURS } from '@/lib/api/keys-rule';

/*
 * An internal app's keys. A key is shown once, in the dialog that makes it,
 * and never again: what stays is its first characters. Rotating makes a new
 * key and either revokes the old one at once or keeps it working for a day
 * while the firm's systems switch over. Revoking is immediate.
 */

const LIFETIMES = [30, 90, 180, 366] as const;

const formatDay = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString('en-PH', { timeZone: 'Asia/Manila', dateStyle: 'medium' }) : '—';

function keyState(k: ApiKeyRow): { label: string; tone: 'emerald' | 'muted' | 'rose' | 'amber' } {
  if (k.revokedAt) return { label: 'Revoked', tone: 'rose' };
  const left = new Date(k.expiresAt).getTime() - Date.now();
  if (left <= 0) return { label: 'Expired', tone: 'muted' };
  if (left < 7 * 24 * 60 * 60 * 1000) return { label: 'Expiring soon', tone: 'amber' };
  return { label: 'Active', tone: 'emerald' };
}

export default function ApiKeysPanel({
  installationId,
  initialKeys,
  canCreate,
  canRevoke,
  apiBase,
}: {
  installationId: string;
  initialKeys: ApiKeyRow[];
  canCreate: boolean;
  canRevoke: boolean;
  /** This instance's /api/v1, for the example call. */
  apiBase: string;
}) {
  const [keys, setKeys] = useState(initialKeys);
  const [dialog, setDialog] = useState<{ replaces: ApiKeyRow | null } | null>(null);
  const [name, setName] = useState('');
  const [days, setDays] = useState<number>(DEFAULT_KEY_DAYS);
  const [overlap, setOverlap] = useState(true);
  const [secret, setSecret] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [revoking, setRevoking] = useState<ApiKeyRow | null>(null);

  const open = (replaces: ApiKeyRow | null) => {
    setDialog({ replaces });
    setName(replaces?.name ?? '');
    setDays(DEFAULT_KEY_DAYS);
    setOverlap(true);
    setSecret(null);
  };
  const close = () => { setDialog(null); setSecret(null); };

  async function create() {
    if (!dialog) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/apps/installations/${installationId}/keys`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: name.trim(),
          expiresInDays: days,
          ...(dialog.replaces ? { replaces: dialog.replaces.id, overlap } : {}),
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(json.message ?? (Array.isArray(json.details) ? json.details.join('; ') : json.error) ?? 'Could not make the key');
        return;
      }
      const replaced = json.replaced as ApiKeyRow | null;
      setKeys((prev) => [json.key as ApiKeyRow, ...prev.map((k) => (replaced && k.id === replaced.id ? replaced : k))]);
      setSecret(json.secret as string);
    } finally {
      setBusy(false);
    }
  }

  async function revoke() {
    if (!revoking) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/apps/installations/${installationId}/keys/${revoking.id}`, { method: 'DELETE' });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(json.message ?? json.error ?? 'Could not revoke the key');
        return;
      }
      setKeys((prev) => prev.map((k) => (k.id === revoking.id ? (json.key as ApiKeyRow) : k)));
      toast.success('Revoked. It stops working now.');
      setRevoking(null);
    } finally {
      setBusy(false);
    }
  }

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      toast.success('Copied');
    } catch {
      toast.error('Could not copy. Select the key and copy it yourself.');
    }
  }

  const field =
    'w-full rounded-lg border border-stone-200 bg-white px-3 py-2 text-sm text-stone-800 dark:border-white/10 dark:bg-white/5 dark:text-stone-100';

  return (
    <div className="space-y-3">
      {canCreate && (
        <div>
          <Button size="sm" onClick={() => open(null)}>New key</Button>
        </div>
      )}

      {keys.length === 0 ? (
        <EmptyState message="No keys yet. A key lets your firm’s software call the API as this app." />
      ) : (
        <ul className="divide-y divide-stone-100 dark:divide-white/5">
          {keys.map((k) => {
            const state = keyState(k);
            const live = state.label !== 'Revoked' && state.label !== 'Expired';
            return (
              <li key={k.id} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0 space-y-1">
                  <p className="text-[14px] font-semibold text-stone-800 dark:text-stone-100">{k.name ?? 'Key'}</p>
                  <div className="flex flex-wrap items-center gap-1.5 text-[12px] text-stone-500 dark:text-stone-400">
                    <MetaChip mono>{k.prefix}…</MetaChip>
                    <span>made {formatDay(k.createdAt)}</span>
                    <span>· expires {formatDay(k.expiresAt)}</span>
                    <span>· last used {formatDay(k.lastUsedAt)}</span>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <StatusPill label={state.label} tone={state.tone} size="sm" />
                  {live && canCreate && <Button size="sm" variant="outline" onClick={() => open(k)}>Rotate</Button>}
                  {live && canRevoke && <Button size="sm" variant="ghostDanger" onClick={() => setRevoking(k)}>Revoke</Button>}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <Modal
        open={dialog !== null}
        onClose={close}
        dismissible={!busy}
        icon={<KeyRound className="h-4 w-4" />}
        title={secret ? 'Copy the key now' : dialog?.replaces ? `Rotate ${dialog.replaces.name ?? 'key'}` : 'New key'}
        description={secret ? 'It is shown this once. Lumilex keeps only its first characters, so a lost key is replaced, not recovered.' : undefined}
        footer={
          secret ? (
            <Button onClick={close}>I’ve stored it</Button>
          ) : (
            <>
              <Button variant="ghost" onClick={close} disabled={busy}>Cancel</Button>
              <Button onClick={create} disabled={busy || !name.trim()}>{busy ? 'Making…' : 'Make the key'}</Button>
            </>
          )
        }
      >
        {secret ? (
          <div className="space-y-3">
            <div className="flex items-start gap-2">
              <code className="block flex-1 break-all rounded-lg bg-stone-100 px-3 py-2 font-mono text-[12px] text-stone-800 dark:bg-white/5 dark:text-stone-100">
                {secret}
              </code>
              <Button size="sm" variant="outline" onClick={() => copy(secret)}>Copy</Button>
            </div>
            <p className="text-[12px] text-stone-500 dark:text-stone-400">Try it:</p>
            <code className="block break-all rounded-lg bg-stone-100 px-3 py-2 font-mono text-[12px] text-stone-700 dark:bg-white/5 dark:text-stone-200">
              {`curl -H "Authorization: Bearer ${secret}" ${apiBase}/me`}
            </code>
          </div>
        ) : (
          <div className="space-y-4">
            <div>
              <label className="mb-1 block text-[12px] font-semibold text-stone-600 dark:text-stone-300" htmlFor="api-key-name">
                What it is for
              </label>
              <input id="api-key-name" className={field} maxLength={80} value={name} onChange={(e) => setName(e.target.value)}
                placeholder="Office server" />
            </div>
            <div>
              <span className="mb-1 block text-[12px] font-semibold text-stone-600 dark:text-stone-300">Expires after</span>
              <div className="flex flex-wrap gap-2">
                {LIFETIMES.map((d) => (
                  <Button key={d} size="sm" variant={days === d ? 'primary' : 'outline'} onClick={() => setDays(d)}>
                    {d === 366 ? 'A year' : `${d} days`}
                  </Button>
                ))}
              </div>
            </div>
            {dialog?.replaces && (
              <label className="flex items-start gap-2 text-[13px] text-stone-700 dark:text-stone-200">
                <input type="checkbox" className="mt-0.5" checked={overlap} onChange={(e) => setOverlap(e.target.checked)} />
                <span>
                  Keep the old key working for {ROTATION_OVERLAP_HOURS} hours, while your systems switch to the new one.
                  Unticked, it stops now.
                </span>
              </label>
            )}
          </div>
        )}
      </Modal>

      <ConfirmDialog
        open={revoking !== null}
        onCancel={() => setRevoking(null)}
        onConfirm={revoke}
        loading={busy}
        variant="danger"
        title={`Revoke ${revoking?.name ?? 'this key'}?`}
        message="It stops working at once. Anything still using it gets an error until it is given another key."
        confirmLabel="Revoke"
      />
    </div>
  );
}
