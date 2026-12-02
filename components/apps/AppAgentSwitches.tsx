'use client';

import { useState } from 'react';
import { toast } from 'sonner';
import { Bot } from 'lucide-react';
import type { Autonomy } from '@/lib/agents/types';
import { AUTONOMY_LABELS } from '@/lib/agents/autonomy';
import { StatusPill } from '@/components/ui/primitives';
import Button from '@/components/ui/Button';

/*
 * What each of a connected app's agents may do in this firm, and the switch
 * for it (docs/rfcs/0001-implementation-spec.md, I4): May suggest, Paused, or
 * Off. There is nothing above May suggest — an agent never acts by itself.
 */

export interface AgentRow {
  agentId: string;
  name: string;
  description: string;
  autonomy: Autonomy;
}

const TONE: Record<Autonomy, 'emerald' | 'amber' | 'muted'> = { propose: 'emerald', read_only: 'amber', disabled: 'muted' };
const CHOICES: Autonomy[] = ['propose', 'read_only', 'disabled'];

export default function AppAgentSwitches({
  installationId, initial, canSwitch,
}: {
  installationId: string;
  initial: AgentRow[];
  canSwitch: boolean;
}) {
  const [rows, setRows] = useState(initial);
  // A new list from the server replaces the local one (adjusting state while rendering, not in an effect).
  const [shown, setShown] = useState(initial);
  if (shown !== initial) {
    setShown(initial);
    setRows(initial);
  }
  const [busy, setBusy] = useState<string | null>(null);

  const change = async (row: AgentRow, autonomy: Autonomy) => {
    if (row.autonomy === autonomy) return;
    setBusy(row.agentId);
    const before = row.autonomy;
    setRows((prev) => prev.map((r) => (r.agentId === row.agentId ? { ...r, autonomy } : r)));
    try {
      const res = await fetch(`/api/apps/installations/${installationId}/agents/${encodeURIComponent(row.agentId)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ autonomy }),
      });
      if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? `Failed (${res.status})`);
      toast.success(`${row.name}: ${AUTONOMY_LABELS[autonomy]}`);
    } catch (err) {
      setRows((prev) => prev.map((r) => (r.agentId === row.agentId ? { ...r, autonomy: before } : r)));
      toast.error(err instanceof Error ? err.message : 'Failed');
    } finally {
      setBusy(null);
    }
  };

  return (
    <ul className="divide-y divide-stone-100 dark:divide-white/5">
      {rows.map((row) => (
        <li key={row.agentId} className="flex flex-wrap items-start justify-between gap-3 py-2.5" data-agent-id={row.agentId}>
          <div className="min-w-0 flex-1">
            <p className="flex items-center gap-1.5 text-[14px] font-semibold text-stone-800 dark:text-stone-100">
              <Bot className="h-3.5 w-3.5 text-stone-400" />
              {row.name}
            </p>
            {row.description && <p className="text-[12px] text-stone-500 dark:text-stone-400">{row.description}</p>}
          </div>
          {canSwitch ? (
            <div className="flex flex-wrap gap-1.5">
              {CHOICES.map((a) => (
                <Button
                  key={a}
                  size="sm"
                  variant={row.autonomy === a ? 'primary' : 'outline'}
                  disabled={busy === row.agentId}
                  onClick={() => change(row, a)}
                  aria-pressed={row.autonomy === a}
                >
                  {AUTONOMY_LABELS[a]}
                </Button>
              ))}
            </div>
          ) : (
            <StatusPill label={AUTONOMY_LABELS[row.autonomy]} tone={TONE[row.autonomy]} size="sm" />
          )}
        </li>
      ))}
    </ul>
  );
}
