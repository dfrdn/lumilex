import Link from 'next/link';
import { APPS, APP_CATEGORIES } from '@/lib/apps/registry';
import { appsForFirm } from '@/lib/apps/firm-apps';
import { connectedIconUrls } from '@/lib/apps/connected';
import type { AppManifest } from '@/lib/apps/manifest';
import { DATA_LABEL, KIND_LABEL, switchStatus } from '@/lib/apps/labels';
import { isSwitchable } from '@/lib/apps/install-unit';
import { changeInput, resolveAppStates } from '@/lib/apps/state';
import { resolveFeatureStates } from '@/lib/firm/features';
import { ALL_PAGES } from '@/lib/nav/pages';
import { canOpen } from '@/lib/nav/access';
import { getSupabaseServerAuthClient } from '@/lib/supabase-server';
import { getServiceDbForFirm } from '@/lib/tenancy/service-db';
import type { Session } from '@/lib/session';
import { CARD } from '@/components/ui/tone';
import { IconChip, MetaChip, StatusPill } from '@/components/ui/primitives';
import type { PillTone } from '@/components/ui/tone';
import AppCardActions from './AppCardActions';

/*
 * The Apps page: every app in the firm's Lumilex (lib/apps/registry.ts), on or
 * off, what it uses and what it sends outside the firm. A partner installs an
 * app after reading where it sends the firm's data; an admin asks a partner to;
 * in a firm with no active partner, any lawyer may (docs/rfcs/0001-apps-platform.md).
 * The buttons on each card are the install rule's own answer for this person.
 */



interface Status { label: string; tone: PillTone; hint?: string; on: boolean }

/** Which content apps this firm has imported, from each app's own source (lib/apps/content.generated.ts). */
async function loadContent(): Promise<Record<string, boolean>> {
  const db = await getSupabaseServerAuthClient();
  const [rules, codes, ruleSets] = await Promise.all([
    db.from('court_rule_sections').select('id', { count: 'exact', head: true }),
    db.from('legal_codes').select('id'),
    db.from('rule_sets').select('id', { count: 'exact', head: true }).eq('source', 'content'),
  ]);
  const codeIds = new Set((codes.data ?? []).map((c: { id: string }) => c.id));
  const imported = (app: AppManifest): boolean => {
    switch (app.content?.type) {
      case 'code': return codeIds.has(app.content.codeId);
      case 'rules-of-court': return (rules.count ?? 0) > 0;
      case 'rule-sets': return (ruleSets.count ?? 0) > 0;
      default: return false;
    }
  };
  return Object.fromEntries(APPS.filter((a) => a.kind === 'content').map((a) => [a.id, imported(a)]));
}

async function personNames(firmId: string, ids: string[]): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  const { data } = await getServiceDbForFirm(firmId).from('team').select('person_id, name').in('person_id', ids);
  return new Map(((data ?? []) as { person_id: string; name: string }[]).map((r) => [r.person_id, r.name]));
}

export default async function AppsDirectory({ session }: { session: Session }) {
  const firmId = session.firmId;
  const role = session.user.role;
  const [states, content, appStates, firmApps] = await Promise.all([
    resolveFeatureStates(firmId),
    loadContent(),
    resolveAppStates(firmId),
    appsForFirm(firmId),
  ]);
  const icons = await connectedIconUrls(firmId, firmApps.filter((a) => a.kind === 'connected').map((a) => a.id));
  const requesters = await personNames(
    firmId,
    [...appStates.values()].map((f) => f.pendingRequest?.requestedBy).filter((id): id is string => !!id),
  );
  const pendingCount = new Set([...appStates.values()].map((f) => f.pendingRequest?.id).filter(Boolean)).size;
  const showRequests = canOpen(role, '/dashboard/apps/requests');
  const showCatalog = canOpen(role, '/dashboard/apps/catalog');

  const statusOf = (app: AppManifest): Status => {
    if (app.kind === 'content') {
      return content[app.id]
        ? { label: 'Imported', tone: 'emerald', on: true }
        : { label: 'Not imported', tone: 'muted', hint: 'Imported per firm by whoever runs your Lumilex', on: false };
    }
    if (app.kind === 'connected') {
      const f = appStates.get(app.id);
      return f?.status === 'needs_reconsent'
        ? { label: 'Asks for more', tone: 'amber', hint: 'A partner has to approve what it now asks for', on: true }
        : { label: 'Installed', tone: 'emerald', on: true };
    }
    if (!app.feature) return { label: app.kind === 'system' ? 'Always on' : 'On', tone: 'emerald', on: true };
    const pill = switchStatus(states[app.feature]);
    return { ...pill, on: states[app.feature].available };
  };

  const pageLinks = (app: AppManifest) => {
    const seen = new Set<string>();
    return app.pages
      .map((href) => ALL_PAGES.find((p) => p.href === href))
      .filter((p): p is NonNullable<typeof p> => !!p && canOpen(role, p.href) && (!p.roles || p.roles.includes(role)))
      .filter((p) => (seen.has(p.label) ? false : (seen.add(p.label), true)))
      .slice(0, 4);
  };

  return (
    <div className="space-y-10">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="max-w-3xl text-sm text-stone-600 dark:text-stone-300">
          Everything in your firm’s Lumilex is an app. System apps are always on. A partner installs the others, after
          reading what each one uses and where it sends your firm’s data; an admin can ask a partner to. In a firm with no
          active partner, any lawyer can install them. Removing an app stops it at once and keeps your records.
        </p>
        <div className="flex shrink-0 flex-wrap gap-x-4 gap-y-1">
          {showCatalog && (
            <Link href="/dashboard/apps/catalog" className="text-[13px] font-medium text-navy-700 hover:underline dark:text-navy-200">
              Catalog →
            </Link>
          )}
          {showRequests && (
            <Link href="/dashboard/apps/requests" className="text-[13px] font-medium text-navy-700 hover:underline dark:text-navy-200">
              Requests{pendingCount > 0 ? ` (${pendingCount} waiting)` : ''} →
            </Link>
          )}
        </div>
      </div>

      {APP_CATEGORIES.map((category) => {
        const apps = firmApps.filter((a) => a.category === category.id);
        if (apps.length === 0) return null;
        return (
          <section key={category.id} aria-labelledby={`apps-${category.id}`}>
            <h2 id={`apps-${category.id}`} className="mb-3 text-[13px] font-semibold uppercase tracking-wide text-stone-500 dark:text-stone-400">
              {category.label}
            </h2>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
              {apps.map((app) => {
                const status = statusOf(app);
                const links = status.on ? pageLinks(app) : [];
                const Icon = app.icon;
                const facts = isSwitchable(app) || app.kind === 'connected' ? appStates.get(app.id) : undefined;
                const iconUrl = icons.get(app.id);
                const rule = facts ? changeInput(facts, session, { kind: 'install' }, undefined, facts.pendingRequest) : null;
                const detailsHref = canOpen(role, `/dashboard/apps/${app.id}`) ? `/dashboard/apps/${app.id}` : null;
                return (
                  <article key={app.id} id={app.id} className={`${CARD} flex flex-col gap-3 p-4 scroll-mt-[72px]`}>
                    <header className="flex items-start justify-between gap-3">
                      <div className="flex items-center gap-2.5 min-w-0">
                        {iconUrl ? (
                          // eslint-disable-next-line @next/next/no-img-element -- a signed URL to the firm's own copy of the icon
                          <img src={iconUrl} alt="" width={36} height={36} className="h-9 w-9 shrink-0 rounded-lg" />
                        ) : (
                          <IconChip accent={status.on ? 'navy' : 'stone'}>
                            <Icon />
                          </IconChip>
                        )}
                        <div className="min-w-0">
                          <h3 className="truncate text-[15px] font-semibold text-stone-800 dark:text-stone-100">{app.name}</h3>
                          <p className="text-[11px] text-stone-500 dark:text-stone-400">{KIND_LABEL[app.kind]}</p>
                        </div>
                      </div>
                      {!rule && <StatusPill label={status.label} tone={status.tone} hint={status.hint} size="sm" />}
                    </header>

                    <p className="text-sm text-stone-600 dark:text-stone-300">{app.description}</p>
                    {!rule && status.hint && <p className="text-[12px] text-stone-500 dark:text-stone-400">{status.hint}.</p>}

                    {app.uses.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[11px] text-stone-500 dark:text-stone-400">Uses</span>
                        {app.uses.map((d) => (
                          <MetaChip key={d}>{DATA_LABEL[d]}</MetaChip>
                        ))}
                      </div>
                    )}

                    <div className="text-[12px] text-stone-600 dark:text-stone-300">
                      {app.sendsOut.length === 0 ? (
                        <p className="text-stone-500 dark:text-stone-400">Nothing leaves your firm’s instance.</p>
                      ) : (
                        <ul className="space-y-1">
                          {app.sendsOut.map((d) => (
                            <li key={d.id}>
                              <span className="font-medium text-stone-700 dark:text-stone-200">Sends to {d.to}:</span> {d.what}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>

                    {links.length > 0 && (
                      <div className={`${rule ? '' : 'mt-auto '}flex flex-wrap gap-x-3 gap-y-1 pt-1 text-[12px]`}>
                        {links.map((p) => (
                          <Link key={p.href} href={p.href} className="text-navy-700 hover:underline dark:text-navy-200">
                            {p.label} →
                          </Link>
                        ))}
                      </div>
                    )}
                    {rule && facts && (
                      <div className="mt-auto border-t border-stone-100 pt-3 dark:border-white/5">
                        <AppCardActions
                          appId={app.id}
                          unit={facts.unit.map((a) => a.id)}
                          appName={app.name}
                          facts={{
                            actor: rule.actor, firm: rule.firm, app: rule.app, installation: rule.installation,
                            request: rule.request, consentHashCurrent: rule.consentHashCurrent,
                          }}
                          initialState={{ label: status.label, tone: status.tone, hint: status.hint }}
                          requestedByName={facts.pendingRequest ? requesters.get(facts.pendingRequest.requestedBy) ?? null : null}
                          detailsHref={detailsHref}
                        />
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          </section>
        );
      })}
    </div>
  );
}
