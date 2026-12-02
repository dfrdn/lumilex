import { Plug } from 'lucide-react';
import { extensionsForLocation } from '@/lib/apps/extensions';
import { appBaseUrl } from '@/lib/app-url';
import type { PanelLocation } from '@/lib/apps/panels';
import SectionCard from '@/components/ui/SectionCard';
import AppPanel from './AppPanel';
import AppActions, { type AppActionItem } from './AppActions';

/*
 * What the firm's installed outside apps add to one record's page
 * (docs/rfcs/0001-implementation-spec.md, H3): their actions, then their
 * panels. Nothing renders for a firm without Connected apps, or when no app
 * placed anything here. A removed app is gone from the next render: it reads
 * live installations only.
 */
export default async function AppExtensions({ firmId, location, recordId }: { firmId: string; location: PanelLocation; recordId: string }) {
  const extensions = await extensionsForLocation(firmId, location);
  if (extensions.length === 0) return null;
  const instanceOrigin = new URL(appBaseUrl()).origin;
  const actions: AppActionItem[] = extensions.flatMap((e) =>
    e.actions.map((a) => ({ installationId: e.installationId, appName: e.appName, host: e.host, action: { id: a.id, label: a.label } })),
  );

  return (
    <div className="mt-6 space-y-5" data-app-extensions={location}>
      {actions.length > 0 && (
        <SectionCard title="From your apps" icon={<Plug />}>
          <AppActions location={location} recordId={recordId} items={actions} />
        </SectionCard>
      )}
      {extensions.flatMap((e) =>
        e.panels.map((p) => (
          <AppPanel
            key={`${e.installationId}:${p.id}`}
            installationId={e.installationId}
            appName={e.appName}
            host={e.host}
            location={location}
            recordId={recordId}
            panel={{ id: p.id, title: p.title, url: p.url, height: p.height }}
            instanceOrigin={instanceOrigin}
          />
        )),
      )}
    </div>
  );
}
