'use client';

import { useState } from 'react';
import { toast } from 'sonner';
import { KeyRound, Loader2, Plus, RefreshCw, Trash2, X } from 'lucide-react';
import { Caution, Field, Panel, TextArea, Toggle, postJson } from '@/components/platform/form-ui';
import { confirmAction } from '@/components/ui/confirm';
import type { CatalogRow } from '@/lib/apps/catalog-store';
import type { CatalogKey } from '@/lib/apps/catalog-verify';
import type { PlatformSettings } from '@/lib/apps/instance-policy';
import type { KnownCatalog } from '@/lib/platform/known-catalogs';

/**
 * The catalogs this instance trusts, and its two answers on apps from outside
 * (docs/rfcs/0001-implementation-spec.md, J3). A catalog is an https address
 * and the Ed25519 keys it may be signed with; the daily run keeps a catalog
 * only when it verifies, and shows here why it did not. Every change reaches
 * every firm and is written into each firm's audit log.
 */

const formatWhen = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString('en-PH', { timeZone: 'Asia/Manila', dateStyle: 'medium', timeStyle: 'short' }) : 'never';

const MAX_KEYS = 5;
const KEY_HINT = 'A catalog’s maintainers publish it. Check it some other way before you pin it.';

interface KeyDraft { kid: string; key: string }
const emptyKey = (): KeyDraft => ({ kid: '', key: '' });
const asKey = (d: KeyDraft): CatalogKey => ({ kid: d.kid.trim(), ed25519_spki_b64: d.key.replace(/\s+/g, '') });
const keyReady = (d: KeyDraft) => d.kid.trim() !== '' && d.key.trim() !== '';

function KeyFields({ draft, onChange, hint }: { draft: KeyDraft; onChange: (d: KeyDraft) => void; hint?: React.ReactNode }) {
  return (
    <>
      <Field label="Key id (kid)" value={draft.kid} onChange={(v) => onChange({ ...draft, kid: v })} mono placeholder="2026-1" />
      <TextArea label="Ed25519 public key (SubjectPublicKeyInfo, base64)" value={draft.key} onChange={(v) => onChange({ ...draft, key: v })}
        rows={2} placeholder="MCowBQYDK2VwAyEA…" hint={hint ?? KEY_HINT} />
    </>
  );
}

/** The keys a trusted catalog may be signed with: pin the maintainers' new kid before they use it, drop the old one after. */
function KeysEditor({ catalog, busy, onSave }: { catalog: CatalogRow; busy: boolean; onSave: (keys: CatalogKey[], what: string) => void }) {
  const [draft, setDraft] = useState<KeyDraft>(emptyKey());
  const signingKid = catalog.cache?.verifiedKid ?? null;
  const remove = async (kid: string) => {
    const ok = await confirmAction({
      title: `Unpin key ${kid}?`,
      message: kid === signingKid
        ? `The copy you have now was signed with ${kid}. Once it is gone, the catalog verifies only if its maintainers sign with a key still pinned.`
        : 'Catalogs signed with it will no longer verify.',
      confirmLabel: 'Unpin', danger: true,
    });
    if (ok) onSave(catalog.publicKeys.filter((k) => k.kid !== kid), `Unpinned ${kid}`);
  };
  const taken = catalog.publicKeys.some((k) => k.kid === draft.kid.trim());
  return (
    <div className="mt-2 rounded-lg border border-[var(--border-color)] p-3 space-y-3" data-catalog-keys={catalog.id}>
      <ul className="space-y-1">
        {catalog.publicKeys.map((k) => (
          <li key={k.kid} className="flex items-center gap-2 text-xs">
            <span className="font-mono text-foreground">{k.kid}</span>
            {k.kid === signingKid && <span className="text-[var(--text-muted)]">signed the current copy</span>}
            <button type="button" onClick={() => remove(k.kid)} disabled={busy || catalog.publicKeys.length <= 1}
              aria-label={`Unpin ${k.kid}`}
              className="ml-auto inline-flex items-center gap-1 px-2 py-0.5 rounded border border-[var(--border-color)] text-red-600 disabled:opacity-40">
              <X className="w-3 h-3" /> Unpin
            </button>
          </li>
        ))}
      </ul>
      {catalog.publicKeys.length < MAX_KEYS && (
        <>
          <KeyFields draft={draft} onChange={setDraft} hint="Pin a new key before its maintainers sign with it." />
          {taken && <p className="text-[11px] text-red-600">That kid is already pinned.</p>}
          <button type="button" disabled={busy || !keyReady(draft) || taken}
            onClick={() => { onSave([...catalog.publicKeys, asKey(draft)], `Pinned ${draft.kid.trim()}`); setDraft(emptyKey()); }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-navy-800 text-white hover:bg-navy-700 disabled:opacity-50">
            <Plus className="w-3.5 h-3.5" /> Pin key
          </button>
        </>
      )}
    </div>
  );
}

function Row({ catalog, busy, onToggle, onCheck, onRemove, onKeys }: {
  catalog: CatalogRow;
  busy: boolean;
  onToggle: (on: boolean) => void;
  onCheck: () => void;
  onRemove: () => void;
  onKeys: (keys: CatalogKey[], what: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [now] = useState(() => Date.now());
  const expired = catalog.cache ? Date.parse(catalog.cache.expiresAt) <= now : false;
  return (
    <li className="px-3 py-3 space-y-1.5" data-catalog={catalog.id}>
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-1">
          <span className="text-sm text-foreground">{catalog.name}</span>
          <span className="ml-2 font-mono text-[11px] text-[var(--text-muted)] break-all">{catalog.url}</span>
        </div>
        <Toggle checked={catalog.enabled} onChange={onToggle} label={`Trust ${catalog.name}`} disabled={busy} />
        <button type="button" onClick={onCheck} disabled={busy || !catalog.enabled}
          className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs rounded-lg border border-[var(--border-color)] text-[var(--text-secondary)] hover:text-foreground disabled:opacity-50">
          {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />} Check now
        </button>
        <button type="button" onClick={() => setEditing((e) => !e)} disabled={busy} aria-expanded={editing}
          className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs rounded-lg border border-[var(--border-color)] text-[var(--text-secondary)] hover:text-foreground disabled:opacity-50">
          <KeyRound className="w-3.5 h-3.5" /> Keys
        </button>
        <button type="button" onClick={onRemove} disabled={busy}
          className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs rounded-lg border border-[var(--border-color)] text-red-600 disabled:opacity-50">
          <Trash2 className="w-3.5 h-3.5" /> Remove
        </button>
      </div>
      <p className="text-[11px] text-[var(--text-secondary)]">
        Keys {catalog.publicKeys.map((k) => k.kid).join(', ')} ·{' '}
        {catalog.cache
          ? `sequence ${catalog.cache.sequence}, signed with ${catalog.cache.verifiedKid}, ${expired ? 'expired' : 'good until'} ${formatWhen(catalog.cache.expiresAt)}`
          : 'nothing verified yet'}
        {' · '}last checked {formatWhen(catalog.lastCheckedAt)}
      </p>
      {catalog.lastError && <p className="text-[11px] text-red-600">{catalog.lastError}</p>}
      {editing && <KeysEditor catalog={catalog} busy={busy} onSave={onKeys} />}
    </li>
  );
}

export default function CatalogsSection({
  initialCatalogs,
  initialSettings,
  known,
}: {
  initialCatalogs: CatalogRow[];
  initialSettings: PlatformSettings;
  known: readonly KnownCatalog[];
}) {
  const [catalogs, setCatalogs] = useState(initialCatalogs);
  const [settings, setSettings] = useState(initialSettings);
  const [busy, setBusy] = useState<string | null>(null);
  const [form, setForm] = useState({ name: '', url: '' });
  const [keys, setKeys] = useState<KeyDraft[]>([emptyKey()]);
  const [keysAt, setKeysAt] = useState<string | null>(null);

  async function run(id: string, fn: () => Promise<void>) {
    setBusy(id);
    try {
      await fn();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed');
    } finally {
      setBusy(null);
    }
  }

  const reportRefresh = (refresh: unknown) => {
    const r = refresh as { outcome?: string; detail?: string } | null;
    if (!r) return;
    if (r.outcome === 'updated' || r.outcome === 'unchanged') toast.success('The catalog verified');
    else if (r.outcome === 'refused') toast.error(`Not trusted yet: ${r.detail ?? 'it did not verify'}`);
  };

  const add = () => run('add', async () => {
    const json = await postJson('/api/platform/catalogs', 'POST', {
      name: form.name.trim(), url: form.url.trim(), publicKeys: keys.map(asKey),
    });
    setCatalogs(json.catalogs as CatalogRow[]);
    setForm({ name: '', url: '' });
    setKeys([emptyKey()]);
    setKeysAt(null);
    reportRefresh(json.refresh);
  });

  const toggle = (c: CatalogRow, enabled: boolean) => run(c.id, async () => {
    const json = await postJson(`/api/platform/catalogs/${c.id}`, 'PATCH', { enabled });
    setCatalogs(json.catalogs as CatalogRow[]);
    toast.success(enabled ? 'Trusted again' : 'No longer trusted');
  });

  const check = (c: CatalogRow) => run(c.id, async () => {
    const json = await postJson(`/api/platform/catalogs/${c.id}`, 'PATCH', { refresh: true });
    setCatalogs(json.catalogs as CatalogRow[]);
    reportRefresh(json.refresh);
  });

  const saveKeys = (c: CatalogRow, publicKeys: CatalogKey[], what: string) => run(c.id, async () => {
    const json = await postJson(`/api/platform/catalogs/${c.id}`, 'PATCH', { publicKeys });
    setCatalogs(json.catalogs as CatalogRow[]);
    toast.success(what);
  });

  const remove = (c: CatalogRow) => run(c.id, async () => {
    const ok = await confirmAction({
      title: `Stop trusting ${c.name}?`,
      message: 'Its apps leave every firm’s catalog and its revocations stop applying. Apps firms installed from it keep running.',
      confirmLabel: 'Remove', danger: true,
    });
    if (!ok) return;
    const json = await postJson('/api/platform/catalogs', 'DELETE', { id: c.id });
    setCatalogs(json.catalogs as CatalogRow[]);
    toast.success('Removed');
  });

  const setting = (key: keyof PlatformSettings, value: boolean) => run(key, async () => {
    const json = await postJson('/api/platform/settings', 'PATCH', { [key]: value });
    setSettings(json.settings as PlatformSettings);
    toast.success('Saved');
  });

  const kids = keys.map((k) => k.kid.trim());
  const ready = form.name.trim() && /^https:\/\//.test(form.url.trim()) && keys.every(keyReady) && new Set(kids).size === kids.length;

  return (
    <>
      <Panel
        title="Catalogs"
        description="Signed lists of apps and content packs from outside. Firms browse the catalogs you trust and install from them; each app's manifest is held to the digest its catalog lists. A catalog is kept only when its signature verifies with a key you pinned, its sequence moves forward and it expires within 14 days."
      >
        {catalogs.length === 0 ? (
          <p className="text-sm text-[var(--text-secondary)]">
            No catalog is trusted. Firms can still install apps by their manifest address, if you allow it below; nothing else changes.
          </p>
        ) : (
          <ul className="divide-y divide-[var(--border-color)] rounded-lg border border-[var(--border-color)]">
            {catalogs.map((c) => (
              <Row key={c.id} catalog={c} busy={busy === c.id} onToggle={(on) => toggle(c, on)} onCheck={() => check(c)} onRemove={() => remove(c)}
                onKeys={(k, what) => saveKeys(c, k, what)} />
            ))}
          </ul>
        )}

        <div className="rounded-lg border border-[var(--border-color)] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-medium text-foreground">Trust a catalog</h3>
            {known.map((k) => (
              <button key={k.id} type="button"
                onClick={() => { setForm((f) => ({ ...f, name: k.name, url: k.url })); setKeysAt(k.keysAt); }}
                className="text-xs text-navy-700 hover:underline dark:text-navy-200">
                Use the {k.name}
              </button>
            ))}
          </div>
          <div className="grid gap-3 md:grid-cols-2">
            <Field label="Name" value={form.name} onChange={(v) => setForm((f) => ({ ...f, name: v }))} placeholder="Our partners’ catalog" />
            <Field label="Address" value={form.url} onChange={(v) => setForm((f) => ({ ...f, url: v }))} mono
              placeholder="https://apps.example.com/catalog.json" hint="Its signature is read from the same address with .sig added." />
          </div>
          {keys.map((k, i) => (
            <div key={i} className="space-y-3">
              {keys.length > 1 && (
                <div className="flex items-center justify-between">
                  <span className="text-xs text-[var(--text-secondary)]">Key {i + 1}</span>
                  <button type="button" onClick={() => setKeys((ks) => ks.filter((_, j) => j !== i))}
                    className="inline-flex items-center gap-1 text-xs text-red-600"><X className="w-3 h-3" /> Drop</button>
                </div>
              )}
              <KeyFields draft={k} onChange={(d) => setKeys((ks) => ks.map((x, j) => (j === i ? d : x)))}
                hint={keysAt ? <>Copy it from {keysAt}, and check it against what the maintainers told you some other way.</> : undefined} />
            </div>
          ))}
          {keys.length < MAX_KEYS && (
            <button type="button" onClick={() => setKeys((ks) => [...ks, emptyKey()])}
              className="text-xs text-navy-700 hover:underline dark:text-navy-200">
              Pin another key
            </button>
          )}
          <button type="button" onClick={add} disabled={!ready || busy !== null}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg bg-navy-800 text-white hover:bg-navy-700 disabled:opacity-50">
            {busy === 'add' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />} Trust it
          </button>
        </div>
        <Caution>
          Trusting a catalog lets every firm on this instance install what it lists, and lets its revocations suspend apps
          in every firm. Pin only keys you got from its maintainers. To follow a rotation, pin their new key under Keys before
          they sign with it, then unpin the old one; the catalog keeps its place, so an older copy is still refused.
        </Caution>
      </Panel>

      <Panel title="Apps from outside" description="Your two answers for every firm on this instance.">
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-sm text-foreground">Install by manifest address</p>
            <p className="text-xs text-[var(--text-secondary)] mt-0.5">
              Off, a partner can install an app only when a catalog you trust lists it. Apps already installed keep running.
            </p>
          </div>
          <Toggle checked={settings.manifestUrlInstalls} onChange={(v) => setting('manifestUrlInstalls', v)}
            label="Install by manifest address" disabled={busy !== null} />
        </div>
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-sm text-foreground">Suspend what a catalog revokes</p>
            <p className="text-xs text-[var(--text-secondary)] mt-0.5">
              On, a version a trusted catalog revokes is suspended in every firm on the next daily run: its access stops and
              the firm’s partners are told. Off, it keeps running.
            </p>
          </div>
          <Toggle checked={settings.autoSuspendRevoked} onChange={(v) => setting('autoSuspendRevoked', v)}
            label="Suspend what a catalog revokes" disabled={busy !== null} />
        </div>
      </Panel>
    </>
  );
}
