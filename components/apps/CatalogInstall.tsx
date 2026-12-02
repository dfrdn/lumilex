'use client';

import { useState } from 'react';
import { toast } from 'sonner';
import { Loader2 } from 'lucide-react';
import Button from '@/components/ui/Button';
import type { ConsentDocument } from '@/lib/apps/consent';
import { ConsentDocumentView } from './ConsentSheet';

/*
 * Installing from the catalog (docs/rfcs/0001-implementation-spec.md, J3).
 * A connected app sends the person to its own install page, which brings them
 * back to the authorize page here. A content pack is fetched and shown first;
 * the person confirms the exact document they read, and its rule sets become
 * the firm's own.
 */

type Phase =
  | { at: 'idle' }
  | { at: 'reading'; document: ConsentDocument; consentHash: string }
  | { at: 'done'; created: number; updated: number; unchanged: number };

async function post(appId: string, body: Record<string, unknown>): Promise<{ status: number; json: Record<string, unknown> }> {
  const res = await fetch(`/api/apps/catalog/${encodeURIComponent(appId)}/install`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  return { status: res.status, json: (await res.json().catch(() => ({}))) as Record<string, unknown> };
}

export default function CatalogInstall({
  appId, kind, appName, firmName, canStart, startLabel,
}: {
  appId: string;
  kind: 'connected' | 'content';
  appName: string;
  firmName: string;
  /** Whether this person can begin: the server decides again either way. */
  canStart: boolean;
  startLabel: string;
}) {
  const [phase, setPhase] = useState<Phase>({ at: 'idle' });
  const [busy, setBusy] = useState(false);
  const [agreed, setAgreed] = useState(false);

  async function start() {
    setBusy(true);
    try {
      const { status, json } = await post(appId, {});
      if (kind === 'connected') {
        if (status === 200 && typeof json.redirect === 'string') {
          window.location.assign(json.redirect);
          return;
        }
        toast.error(String(json.message ?? 'It could not be started.'));
        return;
      }
      if (status === 409 && (json.error === 'consent_required' || json.error === 'consent_stale') && json.document) {
        setPhase({ at: 'reading', document: json.document as ConsentDocument, consentHash: String(json.consentHash) });
        return;
      }
      toast.error(String(json.message ?? 'The pack could not be read.'));
    } finally {
      setBusy(false);
    }
  }

  async function confirm() {
    if (phase.at !== 'reading') return;
    setBusy(true);
    try {
      const { status, json } = await post(appId, { consentHash: phase.consentHash });
      if (status === 200) {
        setPhase({ at: 'done', created: Number(json.created ?? 0), updated: Number(json.updated ?? 0), unchanged: Number(json.unchanged ?? 0) });
        toast.success(`${appName} added`);
        return;
      }
      if (status === 409 && json.error === 'consent_stale' && json.document) {
        setAgreed(false);
        setPhase({ at: 'reading', document: json.document as ConsentDocument, consentHash: String(json.consentHash) });
        toast.message('It changed while you were reading. This is what it adds now.');
        return;
      }
      toast.error(String(json.message ?? 'It could not be added.'));
    } finally {
      setBusy(false);
    }
  }

  if (phase.at === 'done') {
    return (
      <p className="text-[13px] text-emerald-700 dark:text-emerald-300" data-catalog-installed>
        Added to your firm’s rule sets: {phase.created} new{phase.updated ? `, ${phase.updated} updated` : ''}
        {phase.unchanged ? `, ${phase.unchanged} already there` : ''}. They are in deadline chains now.
      </p>
    );
  }

  if (phase.at === 'reading') {
    return (
      <div className="space-y-4">
        <ConsentDocumentView document={phase.document} />
        <label className="flex items-start gap-2 text-[13px] font-medium text-stone-800 dark:text-stone-100">
          <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} className="mt-0.5" />
          I approve this for {firmName}. My name is recorded.
        </label>
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="subtle" onClick={() => { setPhase({ at: 'idle' }); setAgreed(false); }} disabled={busy}>Cancel</Button>
          <Button variant="primary" onClick={confirm} disabled={!agreed || busy}>
            {busy && <Loader2 className="h-4 w-4 animate-spin" />} Add to {firmName}
          </Button>
        </div>
      </div>
    );
  }

  if (!canStart) return null;
  return (
    <Button variant="primary" onClick={start} disabled={busy}>
      {busy && <Loader2 className="h-4 w-4 animate-spin" />} {startLabel}
    </Button>
  );
}
