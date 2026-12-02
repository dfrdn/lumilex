'use client';

import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { ShieldCheck } from 'lucide-react';
import Modal from '@/components/ui/Modal';
import Button from '@/components/ui/Button';
import { MetaChip } from '@/components/ui/primitives';
import { DATA_LABEL } from '@/lib/apps/labels';
import { SCOPE_TEXT, type Scope } from '@/lib/apps/scopes';
import type { ConsentDocument, ConsentDiff } from '@/lib/apps/consent';
import type { Disclosure } from '@/lib/apps/manifest';

/*
 * The consent screen (docs/rfcs/0001-implementation-spec.md, 0.6): what the app
 * sees, where it sends the firm's data, and who is approving. The button posts
 * back the hash of exactly the document shown here; if the app changed while
 * it was open, the server answers 409 and the sheet reloads it.
 */

export type ConsentMode = 'install' | 'request' | 'approve' | 'reconsent' | 'grant';

interface ConsentPayload {
  document: ConsentDocument;
  consentHash: string;
  firmName: string;
  reconsent: { approvedBy: string | null; approvedAt: string | null; diff: ConsentDiff } | null;
}

const BUTTON: Record<ConsentMode, string> = {
  install: 'Install',
  request: 'Ask a partner to approve',
  approve: 'Approve and install',
  reconsent: 'Approve again',
  grant: 'Allow',
};

function endpoint(mode: ConsentMode, appId: string, requestId?: string, disclosureId?: string): string {
  switch (mode) {
    case 'install': return `/api/apps/${appId}/install`;
    case 'request': return `/api/apps/${appId}/requests`;
    case 'approve': return `/api/apps/requests/${requestId}/approve`;
    case 'reconsent': return `/api/apps/${appId}/reconsent`;
    case 'grant': return `/api/apps/${appId}/disclosures/${disclosureId}`;
  }
}

const formatDay = (iso: string) =>
  new Date(iso).toLocaleDateString('en-PH', { timeZone: 'Asia/Manila', dateStyle: 'medium' });

function DisclosureCard({ d }: { d: Disclosure }) {
  const abroad = d.location && /outside the philippines/i.test(d.location);
  return (
    <li id={d.id} className="rounded-lg border border-stone-200 p-3 text-[13px] dark:border-white/10">
      <p className="font-semibold text-stone-800 dark:text-stone-100">{d.to}</p>
      <p className="mt-0.5 text-stone-600 dark:text-stone-300">{d.what}</p>
      {d.purpose && <p className="mt-1 text-[12px] text-stone-500 dark:text-stone-400">Why: {d.purpose}</p>}
      {d.retention && <p className="mt-1 text-[12px] text-stone-500 dark:text-stone-400">Kept: {d.retention}</p>}
      {d.location && (
        <p className={`mt-1 text-[12px] ${abroad ? 'font-medium text-amber-700 dark:text-amber-300' : 'text-stone-500 dark:text-stone-400'}`}>
          Where: {d.location}
        </p>
      )}
      {d.gate === 'call' && (
        <p className="mt-1 text-[12px] text-stone-500 dark:text-stone-400">Optional: only once a partner allows it on its own.</p>
      )}
    </li>
  );
}

/** The document, top to bottom, as a partner reads it. Used by the sheet and the app's own page. */
export function ConsentDocumentView({
  document: doc,
  reconsent,
  only,
}: {
  document: ConsentDocument;
  reconsent?: ConsentPayload['reconsent'];
  /** Show just these disclosures (granting one optional disclosure). */
  only?: string[];
}) {
  const changed = reconsent
    ? [...reconsent.diff.addedDisclosures, ...reconsent.diff.changedDisclosures.map((c) => c.after)]
    : null;
  const disclosures = only ? doc.disclosures.filter((d) => only.includes(d.id)) : changed ?? doc.disclosures;

  return (
    <div className="space-y-5">
      <section>
        {doc.apps.map((a) => (
          <p key={a.id} className="text-sm text-stone-700 dark:text-stone-200">
            <span className="font-semibold">{a.name}</span>
            <span className="text-stone-500 dark:text-stone-400"> · {a.publisher}</span>
          </p>
        ))}
      </section>

      {reconsent && (
        <p className="rounded-lg bg-amber-50 px-3 py-2 text-[13px] text-amber-800 dark:bg-amber-500/10 dark:text-amber-200">
          {reconsent.approvedBy && reconsent.approvedAt
            ? `New since ${reconsent.approvedBy} approved it on ${formatDay(reconsent.approvedAt)}.`
            : 'New since this app was switched on for your firm.'}{' '}
          It stays off until a partner approves this.
        </p>
      )}

      {!only && (
        <section>
          <h3 className="mb-1.5 text-[12px] font-semibold uppercase tracking-wide text-stone-500 dark:text-stone-400">It will see</h3>
          <div className="flex flex-wrap gap-1.5">
            {doc.uses.map((u) => <MetaChip key={u}>{DATA_LABEL[u]}</MetaChip>)}
          </div>
        </section>
      )}

      <section>
        <h3 className="mb-1.5 text-[12px] font-semibold uppercase tracking-wide text-stone-500 dark:text-stone-400">
          {reconsent ? 'What changed' : 'It sends outside your firm'}
        </h3>
        {disclosures.length === 0 ? (
          <p className="text-[13px] text-stone-600 dark:text-stone-300">Nothing leaves your firm.</p>
        ) : (
          <ul className="space-y-2">{disclosures.map((d) => <DisclosureCard key={d.id} d={d} />)}</ul>
        )}
      </section>

      {!only && doc.scopeWhy && doc.scopes.length > 0 && (
        <section>
          <h3 className="mb-1.5 text-[12px] font-semibold uppercase tracking-wide text-stone-500 dark:text-stone-400">What it asks for, and why</h3>
          <ul className="space-y-1.5 text-[13px]">
            {doc.scopes.map((s) => (
              <li key={s}>
                <span className="font-medium text-stone-800 dark:text-stone-100">{SCOPE_TEXT[s as Scope] ?? s}</span>
                {doc.scopeWhy?.[s] && <span className="text-stone-500 dark:text-stone-400"> — {doc.scopeWhy[s]}</span>}
              </li>
            ))}
          </ul>
        </section>
      )}

      {!only && (doc.hosts.redirect.length > 0 || doc.hosts.webhook.length > 0 || doc.hosts.panel.length > 0) && (
        <section>
          <h3 className="mb-1.5 text-[12px] font-semibold uppercase tracking-wide text-stone-500 dark:text-stone-400">Where it connects</h3>
          <ul className="space-y-1 text-[12px] text-stone-600 dark:text-stone-300">
            {doc.hosts.redirect.map((h) => <li key={`r-${h}`}>Sign-in returns to <code>{h}</code></li>)}
            {doc.hosts.webhook.map((h) => <li key={`w-${h}`}>Events may be sent to <code>{h}</code></li>)}
            {doc.hosts.panel.map((h) => <li key={`p-${h}`}>Shows its own pages inside Lumilex from <code>{h}</code></li>)}
          </ul>
        </section>
      )}

      {!only && (
        <section>
          <h3 className="mb-1.5 text-[12px] font-semibold uppercase tracking-wide text-stone-500 dark:text-stone-400">It acts as</h3>
          <p className="text-[13px] text-stone-600 dark:text-stone-300">
            {doc.actsAs ?? 'Nobody. It is part of Lumilex, and each person sees only what they already could.'}
          </p>
        </section>
      )}

      {doc.notes.map((n) => (
        <p key={n} className="text-[13px] text-stone-600 dark:text-stone-300">{n}</p>
      ))}

      <p className="text-[12px] text-stone-500 dark:text-stone-400">
        Removing it stops it at once. What it already sent stays with the recipient under their terms.
      </p>
    </div>
  );
}

export default function ConsentSheet({
  open,
  onClose,
  onDone,
  appId,
  appName,
  mode,
  requestId,
  disclosureId,
}: {
  open: boolean;
  onClose: () => void;
  onDone: (result: { effect: string; id: string }) => void;
  appId: string;
  appName: string;
  mode: ConsentMode;
  requestId?: string;
  disclosureId?: string;
}) {
  const [payload, setPayload] = useState<ConsentPayload | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [agreed, setAgreed] = useState(false);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    if (!open) return;
    let live = true;
    setLoadError(null);
    fetch(`/api/apps/${appId}/consent`, { cache: 'no-store' })
      .then(async (res) => {
        const json = await res.json();
        if (!res.ok) throw new Error(json.message ?? json.error ?? 'Could not load this app');
        if (live) setPayload(json as ConsentPayload);
      })
      .catch((err: unknown) => live && setLoadError(err instanceof Error ? err.message : 'Could not load this app'));
    return () => { live = false; };
  }, [open, appId, reload]);

  useEffect(() => {
    if (!open) { setAgreed(false); setNote(''); setPayload(null); }
  }, [open]);

  async function confirm() {
    if (!payload) return;
    setBusy(true);
    try {
      const res = await fetch(endpoint(mode, appId, requestId, disclosureId), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(mode === 'request'
          ? { consentHash: payload.consentHash, ...(note.trim() ? { note: note.trim() } : {}) }
          : { consentHash: payload.consentHash }),
      });
      const json = await res.json();
      if (res.status === 409 && json.error === 'consent_stale') {
        toast.error(json.message);
        setAgreed(false);
        setReload((n) => n + 1);
        return;
      }
      if (!res.ok) throw new Error(json.message ?? json.error ?? 'Failed');
      onDone({ effect: json.effect, id: json.id });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed');
    } finally {
      setBusy(false);
    }
  }

  const firm = payload?.firmName ?? 'your firm';
  const agreement = mode === 'request'
    ? `I’m asking a partner to approve this for ${firm}. My name is recorded.`
    : `I approve this for ${firm}. My name is recorded.`;

  return (
    <Modal
      open={open}
      onClose={onClose}
      dismissible={!busy}
      size="lg"
      icon={<ShieldCheck />}
      title={mode === 'grant' ? `Allow ${appName} to send this` : appName}
      description={mode === 'request' ? 'A partner approves apps for the firm. They will see what you see here.' : undefined}
      footer={
        <>
          <Button variant="subtle" size="lg" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button variant="primary" size="lg" onClick={confirm} disabled={!payload || !agreed || busy}>
            {busy ? 'Working…' : BUTTON[mode]}
          </Button>
        </>
      }
    >
      {loadError && <p className="text-sm text-rose-600">{loadError}</p>}
      {!payload && !loadError && <p className="text-sm text-stone-500">Loading…</p>}
      {payload && (
        <div className="space-y-5">
          <ConsentDocumentView
            document={payload.document}
            reconsent={mode === 'reconsent' ? payload.reconsent : null}
            only={mode === 'grant' && disclosureId ? [disclosureId] : undefined}
          />
          {mode === 'request' && (
            <label className="block text-[13px] text-stone-700 dark:text-stone-200">
              A note for the partner (optional)
              <textarea
                value={note}
                maxLength={500}
                onChange={(e) => setNote(e.target.value)}
                rows={2}
                className="mt-1 w-full rounded-lg border border-stone-200 bg-transparent px-3 py-2 text-sm dark:border-white/10"
              />
            </label>
          )}
          <label className="flex items-start gap-2 text-[13px] font-medium text-stone-800 dark:text-stone-100">
            <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} className="mt-0.5" />
            {agreement}
          </label>
        </div>
      )}
    </Modal>
  );
}
