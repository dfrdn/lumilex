'use client';

import { useState } from 'react';
import Button from '@/components/ui/Button';

/*
 * The in-product manifest validator (docs/rfcs/0001-implementation-spec.md,
 * G4): a manifest address, fetched the way an install fetches it, and every
 * problem with its JSON pointer. Installs nothing.
 */
interface Result {
  ok: boolean;
  id?: string;
  name?: string;
  host?: string;
  error?: string;
  problems?: { pointer: string; detail: string }[];
}

export default function ManifestValidator() {
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result | null>(null);

  async function check() {
    setBusy(true);
    setResult(null);
    try {
      const res = await fetch('/api/apps/manifest/check', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: url.trim() }),
      });
      const json = await res.json();
      setResult(res.ok ? json : { ok: false, problems: [{ pointer: '', detail: json.error ?? 'Could not check it' }] });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3">
      <p className="text-[13px] text-stone-600 dark:text-stone-300">
        An outside app is installed from its maker’s manifest: the app sends a partner here to approve it. To check a manifest first, give its address.
      </p>
      <div className="flex flex-wrap gap-2">
        <input
          type="url"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder="https://app.example.com/lumilex-manifest.json"
          className="min-w-0 flex-1 rounded-lg border border-stone-200 bg-transparent px-3 py-2 text-sm dark:border-white/10"
        />
        <Button size="sm" variant="outline" onClick={check} disabled={busy || !url.trim().startsWith('https://')}>
          {busy ? 'Checking…' : 'Check'}
        </Button>
      </div>
      {result?.ok && (
        <p className="text-[13px] text-emerald-700 dark:text-emerald-300">
          Valid: {result.name} ({result.id}) from {result.host}.
        </p>
      )}
      {result && !result.ok && (
        <ul className="list-disc space-y-1 pl-5 text-[12px] text-rose-700 dark:text-rose-300">
          {(result.problems ?? []).map((p, i) => <li key={i}><code>{p.pointer || '/'}</code> {p.detail}</li>)}
        </ul>
      )}
    </div>
  );
}
