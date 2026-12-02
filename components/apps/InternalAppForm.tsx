'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import Button from '@/components/ui/Button';
import { SCOPES, SCOPE_TEXT, type Scope } from '@/lib/apps/scopes';
import { SERVICE_ROLES, SERVICE_ROLE_TEXT, checkInternalSpec, internalConsentDocument, type ServiceRole } from '@/lib/apps/internal';
import { browserConsentHash } from '@/lib/apps/consent-hash-browser';
import { ConsentDocumentView } from './ConsentSheet';

/*
 * The consent screen for one of the firm's own apps
 * (docs/rfcs/0001-implementation-spec.md, D1). What is filled in on the left
 * is the document on the right, built by the same pure function the server
 * rebuilds it with; the button posts the hash of the document shown.
 */

/** A firm's own app files no suggestions: only an app with agents does. */
const GRANTABLE: readonly Scope[] = SCOPES.filter((s) => s !== 'proposals:write');

const ROLE_LABEL: Record<ServiceRole, string> = { lawyer: 'Lawyer', finance: 'Finance', admin: 'Admin' };

export default function InternalAppForm({
  mode,
  refusal,
  firmName,
}: {
  /** What this person's click does: install it, or ask a partner. Null: neither. */
  mode: 'install' | 'request' | null;
  refusal: string | null;
  firmName: string;
}) {
  const router = useRouter();
  const [name, setName] = useState('');
  const [scopes, setScopes] = useState<Set<Scope>>(new Set());
  const [role, setRole] = useState<ServiceRole>('lawyer');
  const [disclosure, setDisclosure] = useState('');
  const [note, setNote] = useState('');
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);

  const checked = useMemo(
    () => checkInternalSpec({ name, scopes: [...scopes], role, disclosure }),
    [name, scopes, role, disclosure],
  );
  const document = checked.ok ? internalConsentDocument(checked.spec) : null;

  const toggle = (s: Scope) =>
    setScopes((prev) => {
      const next = new Set(prev);
      if (next.has(s)) next.delete(s);
      else next.add(s);
      return next;
    });

  async function submit() {
    if (!checked.ok || !document || !mode) return;
    setBusy(true);
    try {
      const res = await fetch('/api/apps/internal', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: checked.spec.name,
          scopes: checked.spec.scopes,
          role: checked.spec.role,
          disclosure: checked.spec.disclosure,
          consentHash: await browserConsentHash(document),
          ...(mode === 'request' && note.trim() ? { note: note.trim() } : {}),
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(json.message ?? (Array.isArray(json.details) ? json.details.join('; ') : json.error) ?? 'Could not create the app');
        return;
      }
      toast.success(mode === 'install' ? `${checked.spec.name} is installed` : `A partner has been asked to approve ${checked.spec.name}`);
      router.push(`/dashboard/apps/${json.appId}`);
    } finally {
      setBusy(false);
    }
  }

  const label = 'mb-1 block text-[12px] font-semibold uppercase tracking-wide text-stone-500 dark:text-stone-400';
  const field =
    'w-full rounded-lg border border-stone-200 bg-white px-3 py-2 text-sm text-stone-800 dark:border-white/10 dark:bg-white/5 dark:text-stone-100';

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <div className="space-y-5">
        <div>
          <label className={label} htmlFor="internal-app-name">Name</label>
          <input id="internal-app-name" className={field} maxLength={80} value={name} onChange={(e) => setName(e.target.value)}
            placeholder="Docket sync" />
        </div>

        <div>
          <span className={label}>What it may read and change</span>
          <ul className="space-y-1.5">
            {GRANTABLE.map((s) => (
              <li key={s}>
                <label className="flex cursor-pointer items-start gap-2 text-[13px] text-stone-700 dark:text-stone-200">
                  <input type="checkbox" className="mt-0.5" checked={scopes.has(s)} onChange={() => toggle(s)} />
                  <span><span className="font-mono text-[12px]">{s}</span> · {SCOPE_TEXT[s]}</span>
                </label>
              </li>
            ))}
          </ul>
        </div>

        <div>
          <span className={label}>Access level</span>
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Access level">
            {SERVICE_ROLES.map((r) => (
              <Button key={r} variant={role === r ? 'primary' : 'outline'} size="sm" onClick={() => setRole(r)}
                aria-pressed={role === r}>
                {ROLE_LABEL[r]}
              </Button>
            ))}
          </div>
          <p className="mt-1.5 text-[12px] text-stone-500 dark:text-stone-400">{SERVICE_ROLE_TEXT[role]}.</p>
        </div>

        <div>
          <label className={label} htmlFor="internal-app-destination">Where the data goes</label>
          <textarea id="internal-app-destination" className={`${field} min-h-[72px]`} maxLength={300} value={disclosure}
            onChange={(e) => setDisclosure(e.target.value)}
            placeholder="Our own case-management server, run by our IT staff in the office" />
          <p className="mt-1 text-[12px] text-stone-500 dark:text-stone-400">
            In your own words: whose systems, and where. Partners read this before approving.
          </p>
        </div>

        {mode === 'request' && (
          <div>
            <label className={label} htmlFor="internal-app-note">A note for the partner (optional)</label>
            <textarea id="internal-app-note" className={`${field} min-h-[56px]`} maxLength={500} value={note}
              onChange={(e) => setNote(e.target.value)} />
          </div>
        )}
      </div>

      <div className="space-y-4">
        {document ? (
          <ConsentDocumentView document={document} />
        ) : (
          <p className="text-[13px] text-stone-500 dark:text-stone-400">
            Fill in a name, at least one thing it may read, and where the data goes, to see what a partner will approve.
          </p>
        )}

        {mode ? (
          <>
            {mode === 'install' && (
              <label className="flex items-start gap-2 text-[13px] text-stone-700 dark:text-stone-200">
                <input type="checkbox" className="mt-0.5" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />
                <span>I approve this for {firmName}. My name is recorded.</span>
              </label>
            )}
            <Button onClick={submit} disabled={!document || busy || (mode === 'install' && !agreed)}>
              {busy ? 'Saving…' : mode === 'install' ? 'Install' : 'Ask a partner to approve'}
            </Button>
          </>
        ) : (
          <p className="text-[13px] text-stone-600 dark:text-stone-300">{refusal}</p>
        )}
      </div>
    </div>
  );
}
