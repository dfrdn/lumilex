'use client';

import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Plug } from 'lucide-react';
import { CARD } from '@/components/ui/tone';
import { acceptMessage, clampHeight, isFramablePanelOrigin, type PanelLocation } from '@/lib/apps/panels';

/*
 * One outside app's panel on a record's page (docs/rfcs/0001-implementation-spec.md,
 * H3): its own page in a sandboxed, cross-origin frame, under chrome Lumilex
 * draws and the app cannot reach, naming the app and the host it comes from.
 *
 * The frame gets nothing by being shown. When it says `lumilex:ready`, from
 * its own window and exact origin, the page asks the server for a context for
 * this record — which the server makes only if the viewer can open it — and
 * posts it to that origin alone. The app trades it for a read-only token that
 * acts as the viewer and reaches only this record. It may ask to be resized
 * (within bounds) and to show a short notice; it cannot navigate the page.
 *
 * `allow-same-origin` lets the panel keep its own storage and cookies, and is
 * safe only because the panel is never this instance's own origin: the frame
 * refuses to render one, whatever the manifest says.
 */

const SANDBOX = 'allow-scripts allow-forms allow-same-origin allow-popups allow-popups-to-escape-sandbox';
const MIN_CONTEXT_INTERVAL_MS = 2_000;

export interface AppPanelProps {
  installationId: string;
  appName: string;
  host: string;
  location: PanelLocation;
  recordId: string;
  panel: { id: string; title: string; url: string; height: number };
  instanceOrigin: string;
}

function originOf(url: string): string {
  try {
    return new URL(url).origin;
  } catch {
    return '';
  }
}

export default function AppPanel({ installationId, appName, host, location, recordId, panel, instanceOrigin }: AppPanelProps) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(clampHeight(panel.height));
  const [failed, setFailed] = useState<string | null>(null);
  const origin = originOf(panel.url);
  const framable = isFramablePanelOrigin(origin, instanceOrigin);

  useEffect(() => {
    if (!framable) return;
    let inFlight = false;
    let last = 0;

    const sendContext = async () => {
      const now = Date.now();
      if (inFlight || now - last < MIN_CONTEXT_INTERVAL_MS) return;
      inFlight = true;
      last = now;
      try {
        const res = await fetch(`/api/apps/installations/${installationId}/context`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ location, recordId, purpose: 'panel', placementId: panel.id }),
        });
        if (!res.ok) {
          setFailed(res.status === 404 ? 'This panel is not available for this record.' : 'This panel could not be given its context.');
          return;
        }
        const body = (await res.json()) as { token: string; expiresAt: string };
        frame.current?.contentWindow?.postMessage({ type: 'lumilex:context', token: body.token, expiresAt: body.expiresAt }, origin);
      } catch {
        setFailed('This panel could not be given its context.');
      } finally {
        inFlight = false;
      }
    };

    const onMessage = (event: MessageEvent) => {
      const msg = acceptMessage(event, frame.current?.contentWindow ?? null, origin);
      if (!msg) return;
      if (msg.type === 'ready') void sendContext();
      else if (msg.type === 'resize') setHeight(msg.height);
      else {
        const text = `${appName}: ${msg.message}`;
        if (msg.tone === 'error') toast.error(text);
        else if (msg.tone === 'success') toast.success(text);
        else toast(text);
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [framable, installationId, location, recordId, panel.id, origin, appName]);

  return (
    <section className={`${CARD} overflow-hidden`} data-app-panel={panel.id} data-app-installation={installationId}>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-color)] px-5 py-3">
        <h2 className="inline-flex items-center gap-2 text-[15px] font-semibold text-stone-800 dark:text-stone-100">
          <Plug className="h-[18px] w-[18px] text-stone-400 dark:text-stone-500" />
          {panel.title}
        </h2>
        <span className="text-[12px] text-stone-500 dark:text-stone-400">
          {appName} · From {host}
        </span>
      </div>
      {!framable ? (
        <p className="px-5 py-4 text-[13px] text-stone-500 dark:text-stone-400">This panel cannot be shown here.</p>
      ) : failed ? (
        <p className="px-5 py-4 text-[13px] text-stone-500 dark:text-stone-400">{failed}</p>
      ) : (
        <iframe
          ref={frame}
          src={panel.url}
          title={`${panel.title}, from ${appName}`}
          sandbox={SANDBOX}
          referrerPolicy="no-referrer"
          allow=""
          loading="lazy"
          style={{ height }}
          className="block w-full border-0 bg-white"
        />
      )}
    </section>
  );
}
