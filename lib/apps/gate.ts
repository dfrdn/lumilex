import { NextResponse } from 'next/server';
import { notFound } from 'next/navigation';
import { getSession } from '@/lib/session';
import { resolveFeature } from '@/lib/firm/features';
import { appById } from './registry';
import { appForAdminEntity, appGateForPath } from './paths';

/*
 * The gate on an app a firm can remove (docs/rfcs/0001-implementation-spec.md,
 * B3). While a practice area is uninstalled its pages are not found, its API
 * answers 404 `app_not_installed` on every method, and its data stays where it
 * is, so putting it back restores everything.
 *
 * "Installed" is the feature guard's answer for the app's key: entitled,
 * switched on by an install, consented, and not blocked on the instance.
 * `npm run verify:app-gate` fails on a page or handler of a switchable app
 * that doesn't ask here.
 */

/** Whether the app is on for this firm. An app with no switch always is; an unknown id never is. */
export async function isAppInstalled(firmId: string, appId: string): Promise<boolean> {
  const app = appById(appId);
  if (!app) return false;
  if (!app.feature) return true;
  return (await resolveFeature(firmId, app.feature)).available;
}

/**
 * For a layout or page: not found unless the app is on. The firm is the
 * signed-in person's unless the caller resolved it otherwise (the public
 * intake form, by its host). Nobody signed in is not found too; the proxy has
 * already sent them to sign in before any page of an app renders.
 */
export async function requireAppInstalled(appId: string, firmId?: string): Promise<void> {
  const firm = firmId ?? (await getSession())?.firmId;
  if (!firm || !(await isAppInstalled(firm, appId))) notFound();
}

/** For a route handler: the 404 to return while the app is off, or null. */
export async function refuseUnlessAppInstalled(firmId: string, appId: string): Promise<NextResponse | null> {
  if (await isAppInstalled(firmId, appId)) return null;
  return NextResponse.json({ error: 'app_not_installed', app: appId }, { status: 404 });
}

/** `/admin/[entity]`, page and API alike: the refusal for a table whose app is off, or null. */
export async function refuseUnlessEntityAppInstalled(firmId: string, entity: string): Promise<NextResponse | null> {
  const appId = appForAdminEntity(entity);
  return appId ? refuseUnlessAppInstalled(firmId, appId) : null;
}

/** The page form of {@link refuseUnlessEntityAppInstalled}. */
export async function requireEntityAppInstalled(firmId: string, entity: string): Promise<void> {
  const appId = appForAdminEntity(entity);
  if (appId) await requireAppInstalled(appId, firmId);
}

/** For the route-map guards: not found when the app owning `pathname` is off. */
export async function requirePathAppInstalled(firmId: string, pathname: string): Promise<void> {
  const app = appGateForPath(pathname);
  if (app) await requireAppInstalled(app.id, firmId);
}
