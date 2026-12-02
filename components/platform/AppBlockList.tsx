'use client';

import { useState } from 'react';
import { toast } from 'sonner';
import { Ban, Loader2 } from 'lucide-react';
import { Panel, Caution, postJson } from '@/components/platform/form-ui';
import type { AppBlockRow } from '@/lib/platform/firms';

/**
 * The instance's block list. Blocking an app stops every firm installing or
 * approving it and turns it off where it is installed; a firm can still
 * remove it. Each change is written into every firm's audit log.
 */
export default function AppBlockList({
  apps,
  initial,
}: {
  apps: { id: string; name: string; feature: string | null }[];
  initial: AppBlockRow[];
}) {
  const [policy, setPolicy] = useState(initial);
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);

  const blocked = new Map(policy.filter((p) => p.blocked).map((p) => [p.appId, p]));

  async function change(appId: string, block: boolean) {
    const reason = (reasons[appId] ?? '').trim();
    if (block && !reason) {
      toast.message('Say why, in a line the firms can read');
      return;
    }
    setBusy(appId);
    try {
      const json = await postJson(
        `/api/platform/apps/${appId}/block`,
        block ? 'PUT' : 'DELETE',
        block ? { reason } : {},
      );
      setPolicy(json.policy as AppBlockRow[]);
      toast.success(block ? 'Blocked' : 'Unblocked');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed');
    } finally {
      setBusy(null);
    }
  }

  return (
    <Panel
      title="Block list"
      description="A blocked app can't be installed, requested or approved by any firm on this instance, and is off wherever it is installed. Firms can still remove it. Apps on one switch share a block."
    >
      <ul className="divide-y divide-[var(--border-color)] rounded-lg border border-[var(--border-color)]">
        {apps.map((app) => {
          const row = blocked.get(app.id);
          return (
            <li key={app.id} className="flex flex-wrap items-center gap-3 px-3 py-2.5">
              <div className="min-w-0 flex-1">
                <span className="text-sm text-foreground">{app.name}</span>
                <span className="ml-2 font-mono text-[11px] text-[var(--text-muted)]">{app.id}</span>
                {row && <p className="text-[11px] text-red-600 mt-0.5">Blocked: {row.reason}</p>}
              </div>
              {!row && (
                <input
                  value={reasons[app.id] ?? ''}
                  maxLength={200}
                  placeholder="Why (shown to firms)"
                  onChange={(e) => setReasons((prev) => ({ ...prev, [app.id]: e.target.value }))}
                  className="w-56 px-2.5 py-1 text-xs rounded-lg bg-[var(--background)] border border-[var(--border-color)] text-foreground focus:outline-none focus:ring-1 focus:ring-gold-300"
                />
              )}
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => change(app.id, !row)}
                className="inline-flex items-center gap-1.5 px-3 py-1 text-xs font-medium rounded-lg border border-[var(--border-color)] text-[var(--text-secondary)] hover:text-foreground disabled:opacity-50"
              >
                {busy === app.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Ban className="w-3.5 h-3.5" />}
                {row ? 'Unblock' : 'Block'}
              </button>
            </li>
          );
        })}
      </ul>
      <Caution>
        A block is not a way to switch an app on or off for one firm: entitlement is per firm, on its page. A block
        is for an app no firm on this instance should run.
      </Caution>
    </Panel>
  );
}
