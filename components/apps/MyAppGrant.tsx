'use client';

import { useState } from 'react';
import { toast } from 'sonner';
import Button from '@/components/ui/Button';
import { confirmAction } from '@/components/ui/confirm';

/*
 * A person's own grant to a connected app (docs/rfcs/0001-implementation-spec.md,
 * G6): whether they have connected it for themselves, and the one control to
 * end it. Connecting starts from the app, which sends them to the authorize
 * page; ending it is here, and takes effect at once.
 */
export default function MyAppGrant({
  installationId,
  appName,
  initialGranted,
}: {
  installationId: string;
  appName: string;
  initialGranted: boolean;
}) {
  const [granted, setGranted] = useState(initialGranted);
  const [busy, setBusy] = useState(false);

  async function revoke() {
    const ok = await confirmAction({
      title: `Disconnect ${appName} from you?`,
      message: 'It stops acting as you at once, and every token it holds for you stops working. What it already read stays with it.',
      confirmLabel: 'Disconnect',
      danger: true,
    });
    if (!ok) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/apps/installations/${installationId}/my-grant`, { method: 'DELETE' });
      const json = await res.json();
      if (!res.ok) throw new Error(json.message ?? json.error ?? 'Failed');
      setGranted(false);
      toast.success(`${appName} no longer acts as you.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed');
    } finally {
      setBusy(false);
    }
  }

  if (!granted) {
    return (
      <p className="text-[13px] text-stone-600 dark:text-stone-300">
        You haven’t connected it for yourself. To connect it, open {appName} and choose to connect your Lumilex account; you will be asked here first.
      </p>
    );
  }
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <p className="text-[13px] text-stone-600 dark:text-stone-300">It acts as you, seeing only what you can see.</p>
      <Button variant="danger" size="sm" onClick={revoke} disabled={busy}>{busy ? 'Working…' : 'Disconnect from me'}</Button>
    </div>
  );
}
