'use client';

import { useState } from 'react';
import { toast } from 'sonner';
import { ExternalLink } from 'lucide-react';
import Button from '@/components/ui/Button';
import type { PanelLocation } from '@/lib/apps/panels';

/*
 * The actions outside apps add to a record (docs/rfcs/0001-implementation-spec.md,
 * H3), each "<label> · <app>". A click asks the server for a context for this
 * record — refused unless the viewer can open it, and recorded in the audit
 * log — then opens the app in a new tab by posting the context to the
 * action's address. The context is never in a URL, so it lands in no history,
 * log or Referer; the new tab has no handle on this one.
 */

export interface AppActionItem {
  installationId: string;
  appName: string;
  host: string;
  action: { id: string; label: string };
}

function postToNewTab(url: string, fields: Record<string, string>): void {
  const form = document.createElement('form');
  form.method = 'POST';
  form.action = url;
  form.target = '_blank';
  form.rel = 'noopener noreferrer';
  form.style.display = 'none';
  for (const [name, value] of Object.entries(fields)) {
    const input = document.createElement('input');
    input.type = 'hidden';
    input.name = name;
    input.value = value;
    form.appendChild(input);
  }
  document.body.appendChild(form);
  form.submit();
  form.remove();
}

export default function AppActions({ location, recordId, items }: { location: PanelLocation; recordId: string; items: AppActionItem[] }) {
  const [busy, setBusy] = useState<string | null>(null);

  const run = async (item: AppActionItem) => {
    const key = `${item.installationId}:${item.action.id}`;
    setBusy(key);
    try {
      const res = await fetch(`/api/apps/installations/${item.installationId}/context`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ location, recordId, purpose: 'action', placementId: item.action.id }),
      });
      if (!res.ok) {
        toast.error(`${item.appName} could not be opened for this record.`);
        return;
      }
      const body = (await res.json()) as { token: string; url: string };
      postToNewTab(body.url, { lumilex_context: body.token });
    } catch {
      toast.error(`${item.appName} could not be opened for this record.`);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="flex flex-wrap gap-2">
      {items.map((item) => {
        const key = `${item.installationId}:${item.action.id}`;
        return (
          <Button
            key={key}
            variant="subtle"
            size="sm"
            disabled={busy !== null}
            onClick={() => void run(item)}
            title={`Opens ${item.appName}, from ${item.host}, in a new tab`}
            data-app-action={item.action.id}
          >
            <ExternalLink className="h-3.5 w-3.5" />
            {item.action.label} · {item.appName}
          </Button>
        );
      })}
    </div>
  );
}
