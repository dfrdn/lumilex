'use client';

import { useState } from 'react';
import { toast } from 'sonner';
import { Loader2, PlayCircle } from 'lucide-react';
import { Panel, Caution, postJson } from '@/components/platform/form-ui';
import { confirmAction } from '@/components/ui/confirm';
import type { OperatorSuspendedApp } from '@/lib/platform/firm-detail';

/**
 * The firm's suspended connected apps, each with the reason it was stopped
 * and a Resume button that says why it is refused while it is. Resuming
 * changes nothing the firm approved; it is recorded in the firm's audit log
 * as the operator, and the firm's partners are told.
 */
export default function SuspendedAppsSection({
  firmId,
  initial,
}: {
  firmId: string;
  initial: OperatorSuspendedApp[];
}) {
  const [apps, setApps] = useState(initial);
  const [busy, setBusy] = useState<string | null>(null);

  async function resume(app: OperatorSuspendedApp) {
    const ok = await confirmAction({
      title: `Resume ${app.name}?`,
      message:
        'It runs again in this firm with what the firm approved: its keys, webhooks and access come back. The firm’s partners are told, and it is recorded in the firm’s audit log as you.',
      confirmLabel: 'Resume',
    });
    if (!ok) return;
    setBusy(app.installationId);
    try {
      const json = await postJson(`/api/platform/firms/${firmId}/apps/${app.installationId}/resume`, 'POST', {});
      setApps(json.suspended as OperatorSuspendedApp[]);
      toast.success(`${app.name} resumed`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed');
    } finally {
      setBusy(null);
    }
  }

  if (apps.length === 0) return null;

  return (
    <Panel
      title="Suspended apps"
      description="Connected apps a trusted catalog suspended here because it revoked the version the firm runs. One can be resumed once no trusted catalog revokes that version and this instance does not block it."
    >
      <ul className="divide-y divide-[var(--border-color)] rounded-lg border border-[var(--border-color)]">
        {apps.map((app) => (
          <li key={app.installationId} className="flex flex-wrap items-start gap-3 px-3 py-2.5" data-suspended-app={app.appId}>
            <div className="min-w-0 flex-1">
              <span className="text-sm text-foreground">{app.name}</span>
              <span className="ml-2 font-mono text-[11px] text-[var(--text-muted)]">
                {app.appId} · {app.version}
              </span>
              {app.reason && <p className="text-[11px] text-red-600 mt-0.5">{app.reason}</p>}
              {app.refusalText && (
                <p className="text-[11px] text-[var(--text-secondary)] mt-0.5" data-resume-refusal={app.refusal ?? ''}>
                  {app.refusalText}
                </p>
              )}
            </div>
            <button
              type="button"
              disabled={busy !== null || app.refusal !== null}
              title={app.refusalText ?? undefined}
              onClick={() => resume(app)}
              className="inline-flex items-center gap-1.5 px-3 py-1 text-xs font-medium rounded-lg border border-[var(--border-color)] text-[var(--text-secondary)] hover:text-foreground disabled:opacity-50"
            >
              {busy === app.installationId ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <PlayCircle className="w-3.5 h-3.5" />}
              Resume
            </button>
          </li>
        ))}
      </ul>
      <Caution>
        Resuming is not a review. A catalog revoked this version for a reason; resume it only once that reason is
        gone, or the firm has asked for it back knowing why.
      </Caution>
    </Panel>
  );
}
