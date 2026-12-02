'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { toast } from 'sonner';
import { Bot, CalendarClock, CheckSquare, ExternalLink, Lightbulb, Scale } from 'lucide-react';
import type { SuggestionView } from '@/lib/agents/suggestions';
import { DISMISS_REASONS, DISMISS_REASON_HINTS, DISMISS_REASON_LABELS, type DismissReason } from '@/lib/agents/dismissal';
import SectionCard from '@/components/ui/SectionCard';
import EmptyState from '@/components/ui/EmptyState';
import Button from '@/components/ui/Button';
import Modal from '@/components/ui/Modal';
import { MetaChip, StatusPill } from '@/components/ui/primitives';
import DatePickerInput from '@/components/DatePickerInput';

/*
 * The Suggestions screen's list (docs/rfcs/0001-implementation-spec.md, I4).
 * Every word an app sent — its reasoning, its evidence labels — is shown as
 * text, attributed to the app and its host, never as markup. Deciding one
 * removes it from the list at once; a refusal puts it back.
 */

const formatDay = (day: string | null) =>
  day ? new Date(`${day}T00:00:00+08:00`).toLocaleDateString('en-PH', { timeZone: 'Asia/Manila', dateStyle: 'medium' }) : 'no due date';
const formatWhen = (iso: string) =>
  new Date(iso).toLocaleString('en-PH', { timeZone: 'Asia/Manila', dateStyle: 'medium', timeStyle: 'short' });

type Edits = Record<string, unknown>;

const hostOf = (url: string) => {
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
};

async function decide(id: number, action: 'accept' | 'dismiss', body: unknown): Promise<{ ok: boolean; error?: string }> {
  const res = await fetch(`/api/agent-proposals/${id}/${action}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const json = (await res.json().catch(() => ({}))) as { error?: string; problems?: { detail: string }[] };
  if (res.ok) return { ok: true };
  return { ok: false, error: json.problems?.[0]?.detail ?? json.error ?? `Failed (${res.status})` };
}

function Preview({ s }: { s: SuggestionView }) {
  if (s.preview.task) {
    const t = s.preview.task;
    return (
      <div className="rounded-lg border border-stone-200 bg-stone-50/70 px-3 py-2 text-[13px] dark:border-white/10 dark:bg-white/[0.03]">
        <p className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-stone-400 dark:text-stone-500">Accepting creates</p>
        <p className="flex items-start gap-1.5 text-stone-800 dark:text-stone-100">
          <CheckSquare className="mt-0.5 h-3.5 w-3.5 shrink-0 text-stone-400" />
          <span>
            The task <span className="font-semibold">{t.name}</span> on this matter, due {formatDay(t.dueDate)}
            {t.assignees.length > 0 ? `, assigned to ${t.assignees.join(', ')}` : ', assigned to nobody yet'}.
          </span>
        </p>
      </div>
    );
  }
  const c = s.preview.chain!;
  return (
    <div className="rounded-lg border border-stone-200 bg-stone-50/70 px-3 py-2 text-[13px] dark:border-white/10 dark:bg-white/[0.03]">
      <p className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-stone-400 dark:text-stone-500">Accepting creates</p>
      <p className="mb-1.5 flex items-start gap-1.5 text-stone-800 dark:text-stone-100">
        <CalendarClock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-stone-400" />
        <span>
          The deadline chain <span className="font-semibold">{c.ruleSetName}</span>, counted from {formatDay(c.triggerDate)}
          {c.triggerLabel ? ` (${c.triggerLabel})` : ''}:
        </span>
      </p>
      <ul className="ml-5 list-disc space-y-0.5 text-stone-700 dark:text-stone-300">
        {c.items.map((it, i) => (
          <li key={`${it.label}-${i}`}>
            {it.label} — {it.kind === 'hearing' ? 'a hearing on' : 'due'} {formatDay(it.dueDate)}
          </li>
        ))}
      </ul>
    </div>
  );
}

function SuggestionCard({
  s, busy, onAccept, onEdit, onDismiss,
}: {
  s: SuggestionView;
  busy: boolean;
  onAccept: () => void;
  onEdit: () => void;
  onDismiss: () => void;
}) {
  return (
    <li className="py-3" data-suggestion-id={s.id}>
      <div className="mb-2 flex flex-wrap items-center gap-1.5">
        <StatusPill label={s.kind === 'task' ? 'Task' : 'Deadline chain'} tone={s.kind === 'task' ? 'blue' : 'violet'} size="sm" />
        {s.app ? (
          <StatusPill label="Suggested by an outside app" tone="amber" size="sm" hint="Software from outside your firm. It cannot act on its own." />
        ) : null}
        <MetaChip>
          <Bot className="mr-1 h-3 w-3" />
          {s.agent.name}
          {s.app ? ` · ${s.app.name}` : ''}
        </MetaChip>
        {s.app?.host && <MetaChip mono>From {s.app.host}</MetaChip>}
        <MetaChip>Confidence {Math.round(Math.max(0, Math.min(1, s.confidence)) * 100)}%</MetaChip>
        <span className="ml-auto text-[11px] text-stone-400 dark:text-stone-500">
          {formatWhen(s.createdAt)}{s.expiresAt ? ` · lapses ${formatWhen(s.expiresAt)}` : ''}
        </span>
      </div>

      {s.reasoning && (
        <p className="mb-2 whitespace-pre-wrap text-[13px] text-stone-700 dark:text-stone-300">
          <span className="text-stone-400 dark:text-stone-500">The app says: </span>
          {s.reasoning}
        </p>
      )}

      {s.evidence.length > 0 && (
        <ul className="mb-2 space-y-0.5 text-[12px]">
          {s.evidence.map((e, i) => (
            <li key={`${e.label}-${i}`} className="flex items-center gap-1 text-stone-600 dark:text-stone-400">
              {e.url ? (
                <a href={e.url} target="_blank" rel="noopener noreferrer nofollow" className="inline-flex items-center gap-1 hover:underline">
                  {e.label}
                  <ExternalLink className="h-3 w-3" />
                  <span className="text-stone-400">({hostOf(e.url)})</span>
                </a>
              ) : (
                <span>{e.label}</span>
              )}
            </li>
          ))}
        </ul>
      )}

      <Preview s={s} />

      <div className="mt-2.5 flex flex-wrap gap-2">
        <Button size="sm" onClick={onAccept} disabled={busy} data-action="accept">Accept</Button>
        <Button size="sm" variant="outline" onClick={onEdit} disabled={busy}>Edit and accept</Button>
        <Button size="sm" variant="ghost" onClick={onDismiss} disabled={busy}>Dismiss</Button>
      </div>
    </li>
  );
}

function EditModal({
  s, onClose, onSubmit,
}: {
  s: SuggestionView;
  onClose: () => void;
  onSubmit: (edits: Edits) => void;
}) {
  const [name, setName] = useState(String(s.payload.name ?? ''));
  const [due, setDue] = useState<string | null>((s.payload.due_date as string | null | undefined) ?? null);
  const [trigger, setTrigger] = useState<string | null>((s.payload.trigger_date as string | undefined) ?? null);
  const task = s.kind === 'task';
  const valid = task ? name.trim().length > 0 : !!trigger;
  const submit = () => onSubmit(task ? { name: name.trim(), due_date: due } : { trigger_date: trigger });

  return (
    <Modal
      open
      onClose={onClose}
      title={task ? 'Edit the task, then accept' : 'Edit the trigger date, then accept'}
      description={`On ${s.matterName}. Accepting creates it as you.`}
      icon={<Lightbulb className="h-4 w-4" />}
      size="md"
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button onClick={submit} disabled={!valid}>Accept</Button>
        </div>
      }
    >
      {task ? (
        <div className="space-y-3">
          <label className="block">
            <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-stone-400 dark:text-stone-500">Task</span>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={300}
              className="w-full rounded-lg border border-stone-200 bg-stone-50/80 px-3 py-2 text-sm text-stone-800 dark:border-stone-700 dark:bg-stone-800 dark:text-stone-100"
            />
          </label>
          <div>
            <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-stone-400 dark:text-stone-500">Due</span>
            <DatePickerInput value={due} onChange={setDue} placeholder="No due date" />
          </div>
        </div>
      ) : (
        <div>
          <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-stone-400 dark:text-stone-500">
            Counted from
          </span>
          <DatePickerInput value={trigger} onChange={setTrigger} placeholder="Trigger date" />
          <p className="mt-2 text-[12px] text-stone-500 dark:text-stone-400">
            The rule set stays {s.preview.chain?.ruleSetName}; its deadlines are counted again from the day you pick.
          </p>
        </div>
      )}
    </Modal>
  );
}

function DismissModal({ s, onClose, onSubmit }: { s: SuggestionView; onClose: () => void; onSubmit: (r: DismissReason) => void }) {
  return (
    <Modal open onClose={onClose} title="Why doesn’t it apply?" description={`${s.agent.name}'s suggestion on ${s.matterName}.`} size="sm">
      <div className="space-y-2">
        {DISMISS_REASONS.map((r) => (
          <button
            key={r}
            type="button"
            onClick={() => onSubmit(r)}
            className="w-full rounded-lg border border-stone-200 px-3 py-2 text-left text-[13px] hover:bg-stone-50 dark:border-white/10 dark:hover:bg-white/[0.04]"
          >
            <span className="font-medium text-stone-800 dark:text-stone-100">{DISMISS_REASON_LABELS[r]}</span>
            <span className="text-stone-500 dark:text-stone-400"> — {DISMISS_REASON_HINTS[r]}</span>
          </button>
        ))}
      </div>
    </Modal>
  );
}

export default function SuggestionsBoard({ initial }: { initial: SuggestionView[] }) {
  const [items, setItems] = useState(initial);
  // A new list from the server replaces the local one (adjusting state while rendering, not in an effect).
  const [shown, setShown] = useState(initial);
  if (shown !== initial) {
    setShown(initial);
    setItems(initial);
  }
  const [busy, setBusy] = useState<number | null>(null);
  const [editing, setEditing] = useState<SuggestionView | null>(null);
  const [dismissing, setDismissing] = useState<SuggestionView | null>(null);

  const groups = useMemo(() => {
    const byMatter = new Map<string, SuggestionView[]>();
    for (const s of items) {
      if (!byMatter.has(s.matterId)) byMatter.set(s.matterId, []);
      byMatter.get(s.matterId)!.push(s);
    }
    return [...byMatter.values()];
  }, [items]);

  const run = async (s: SuggestionView, action: 'accept' | 'dismiss', body: unknown, done: string) => {
    setBusy(s.id);
    const index = items.findIndex((x) => x.id === s.id);
    setItems((prev) => prev.filter((x) => x.id !== s.id));
    const result = await decide(s.id, action, body).catch(() => ({ ok: false, error: 'Network error' }));
    setBusy(null);
    if (result.ok) {
      toast.success(done);
      return;
    }
    toast.error(result.error ?? 'Failed');
    setItems((prev) => {
      if (prev.some((x) => x.id === s.id)) return prev;
      const next = [...prev];
      next.splice(Math.min(Math.max(index, 0), next.length), 0, s);
      return next;
    });
  };

  if (items.length === 0) {
    return (
      <EmptyState
        icon={<Lightbulb className="w-8 h-8" />}
        message="Nothing waiting. When an app your firm installed suggests a task or a deadline for one of your matters, it appears here for you to accept or dismiss."
        action={<Link href="/dashboard/apps/connected-apps" className="text-[13px] text-stone-600 underline dark:text-stone-300">Connected apps</Link>}
      />
    );
  }

  return (
    <div className="space-y-5">
      {groups.map((group) => {
        const first = group[0];
        return (
          <SectionCard
            key={first.matterId}
            title={first.clientName ? `${first.matterName} · ${first.clientName}` : first.matterName}
            icon={<Scale />}
            count={group.length}
            actions={<Link href={`/dashboard/matters/${first.matterId}`} className="text-[12px] text-stone-500 hover:underline dark:text-stone-400">Open matter</Link>}
          >
            <ul className="divide-y divide-stone-100 dark:divide-white/5">
              {group.map((s) => (
                <SuggestionCard
                  key={s.id}
                  s={s}
                  busy={busy === s.id}
                  onAccept={() => run(s, 'accept', {}, s.kind === 'task' ? 'Task created' : 'Deadline chain started')}
                  onEdit={() => setEditing(s)}
                  onDismiss={() => setDismissing(s)}
                />
              ))}
            </ul>
          </SectionCard>
        );
      })}
      {editing && (
        <EditModal
          s={editing}
          onClose={() => setEditing(null)}
          onSubmit={(edits) => {
            const s = editing;
            setEditing(null);
            void run(s, 'accept', { edits }, s.kind === 'task' ? 'Task created' : 'Deadline chain started');
          }}
        />
      )}
      {dismissing && (
        <DismissModal
          s={dismissing}
          onClose={() => setDismissing(null)}
          onSubmit={(reason) => {
            const s = dismissing;
            setDismissing(null);
            void run(s, 'dismiss', { reason }, 'Dismissed');
          }}
        />
      )}
    </div>
  );
}
