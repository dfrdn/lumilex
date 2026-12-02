import { NextResponse } from 'next/server';
import { getServiceDbForFirm } from '@/lib/tenancy/service-db';
import { appById } from './registry';
import { isAppInstalled } from './gate';

/*
 * People whose whole job is inside one app. While any of them is active, the
 * app can't be uninstalled (`has_holders`): a liaison officer's every page is
 * under /liaison, so removing Liaison would leave them signed in to nothing.
 * Change their roles first, then remove it. The other way round holds too:
 * nobody is given such a role, or reactivated holding one, while the app is
 * off. supabase/migrations/20261130_app_holders_guard.sql repeats the roles
 * for the count inside the uninstall's own transaction; change both together.
 */

/** The roles that live inside an app, by app id. */
export const HOLDER_ROLES: Readonly<Record<string, readonly string[]>> = {
  liaison: ['liaison_officer', 'chief_liaison_officer'],
};

/** Active staff holding each app's roles, by app id; apps with none are absent. */
export async function countHolders(firmId: string): Promise<Map<string, number>> {
  const db = getServiceDbForFirm(firmId);
  const counts = await Promise.all(
    Object.entries(HOLDER_ROLES).map(async ([appId, roles]) => {
      const { count, error } = await db
        .from('team')
        .select('person_id', { count: 'exact', head: true })
        .eq('active', true)
        .in('role', [...roles]);
      if (error) throw new Error(`team count failed: ${error.message}`);
      return [appId, count ?? 0] as const;
    }),
  );
  return new Map(counts);
}

/** The app a role lives inside, or null for a role every firm has. */
export function appForHolderRole(role: string | null | undefined): string | null {
  if (!role) return null;
  return Object.entries(HOLDER_ROLES).find(([, roles]) => roles.includes(role))?.[0] ?? null;
}

/**
 * For a write that makes someone an active holder of `role` (a role change, a
 * new account, a reactivation): the 409 while the role's app is off, or null.
 */
export async function refuseHolderRoleWhileOff(firmId: string, role: string | null | undefined): Promise<NextResponse | null> {
  const appId = appForHolderRole(role);
  if (!appId || (await isAppInstalled(firmId, appId))) return null;
  const name = appById(appId)?.name ?? appId;
  return NextResponse.json(
    { error: 'app_not_installed', app: appId, message: `${name} is not installed, so nobody can hold this role. Install it from Apps first.` },
    { status: 409 },
  );
}
