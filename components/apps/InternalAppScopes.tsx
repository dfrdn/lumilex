'use client';

import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import Button from '@/components/ui/Button';
import Modal from '@/components/ui/Modal';
import { MetaChip } from '@/components/ui/primitives';
import { SCOPES, SCOPE_TEXT, type Scope } from '@/lib/apps/scopes';
import { checkInternalSpec, internalConsentDocument, type InternalAppSpec } from '@/lib/apps/internal';
import { browserConsentHash } from '@/lib/apps/consent-hash-browser';

const GRANTABLE: readonly Scope[] = SCOPES.filter((s) => s !== 'proposals:write');

/*
 * What an installed internal app may read and change. Taking a scope away
 * applies at once, for every key. Adding one is a new consent, approved the
 * way an install is: the partner (or solo lawyer) reads the change and the
 * button posts the hash of the document that shows it.
 */
export default function InternalAppScopes({
  installationId,
  spec,
  canNarrow,
  canWiden,
  firmName,
}: {
  installationId: string;
  spec: InternalAppSpec;
  canNarrow: boolean;
  canWiden: boolean;
  firmName: string;
}) {
  const [current, setCurrent] = useState<Scope[]>(spec.scopes);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<Set<Scope>>(new Set(spec.scopes));
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);

  const added = [...draft].filter((s) => !current.includes(s));
  const removed = current.filter((s) => !draft.has(s));
  const next = useMemo(() => checkInternalSpec({ ...spec, scopes: [...draft] }), [spec, draft]);

  async function save() {
    if (!next.ok) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/apps/installations/${installationId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          scopes: next.spec.scopes,
          ...(added.length > 0 ? { consentHash: await browserConsentHash(internalConsentDocument(next.spec)) } : {}),
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(json.message ?? (Array.isArray(json.details) ? json.details.join('; ') : json.error) ?? 'Could not change it');
        return;
      }
      setCurrent(next.spec.scopes);
      setEditing(false);
      toast.success(added.length > 0 ? 'Approved and changed' : 'Narrowed. It applies to every key now.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-1.5">
        {current.map((s) => <MetaChip key={s} mono>{s}</MetaChip>)}
      </div>
      {(canNarrow || canWiden) && (
        <Button size="sm" variant="outline" onClick={() => { setDraft(new Set(current)); setAgreed(false); setEditing(true); }}>
          Change what it may do
        </Button>
      )}
      <Modal
        open={editing}
        onClose={() => setEditing(false)}
        dismissible={!busy}
        size="lg"
        title="What it may read and change"
        description={canWiden ? undefined : 'You can take scopes away. Adding one needs a partner.'}
        footer={
          <>
            <Button variant="ghost" onClick={() => setEditing(false)} disabled={busy}>Cancel</Button>
            <Button
              onClick={save}
              disabled={busy || !next.ok || (added.length === 0 && removed.length === 0) || (added.length > 0 && (!canWiden || !agreed))}
            >
              {added.length > 0 ? 'Approve and save' : 'Save'}
            </Button>
          </>
        }
      >
        <ul className="space-y-1.5">
          {GRANTABLE.map((s) => {
            const has = draft.has(s);
            const locked = !has && !canWiden;
            return (
              <li key={s}>
                <label className={`flex items-start gap-2 text-[13px] ${locked ? 'text-stone-400 dark:text-stone-500' : 'cursor-pointer text-stone-700 dark:text-stone-200'}`}>
                  <input
                    type="checkbox"
                    className="mt-0.5"
                    checked={has}
                    disabled={locked}
                    onChange={() => setDraft((prev) => {
                      const d = new Set(prev);
                      if (d.has(s)) d.delete(s);
                      else d.add(s);
                      return d;
                    })}
                  />
                  <span><span className="font-mono text-[12px]">{s}</span> · {SCOPE_TEXT[s]}</span>
                </label>
              </li>
            );
          })}
        </ul>
        {added.length > 0 && canWiden && (
          <label className="mt-4 flex items-start gap-2 text-[13px] text-stone-700 dark:text-stone-200">
            <input type="checkbox" className="mt-0.5" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />
            <span>I approve {added.join(', ')} for {firmName}. My name is recorded.</span>
          </label>
        )}
        {!next.ok && <p className="mt-3 text-[12px] text-rose-600">{next.problems.join('; ')}</p>}
      </Modal>
    </div>
  );
}
