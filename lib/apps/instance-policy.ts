import { cache } from 'react';
import { getSupabase } from '@/lib/supabase';

/*
 * The instance's block list (`platform_app_policy`, a global table). Whoever
 * runs this Lumilex may block an app on it: `resolveFeature` then reports
 * `blocked_on_instance` before anything else, and the install rule refuses to
 * install, request or approve it. Uninstalling a blocked app is never refused.
 *
 * The same table carries the versions a trusted catalog revokes (phase 3),
 * and `platform_settings` the instance's own answers on installs from a
 * manifest address and on suspending what a catalog revokes.
 *
 * Read here and written in lib/platform/firms.ts (`setAppBlocked`,
 * `setRevokedVersions`, `setPlatformSettings`); both are on the eslint
 * allowlist's global-table groups.
 */

export interface AppBlock {
  appId: string;
  reason: string;
  changedAt: string;
}

/** Every blocked app on this instance, by app id. React-cached per request. */
export const loadBlockedApps = cache(async (): Promise<Map<string, AppBlock>> => {
  const { data, error } = await getSupabase()
    .from('platform_app_policy')
    .select('app_id, reason, changed_at')
    .eq('blocked', true);
  if (error) throw new Error(`platform_app_policy read failed: ${error.message}`);
  return new Map(
    ((data ?? []) as { app_id: string; reason: string; changed_at: string }[]).map((r) => [
      r.app_id,
      { appId: r.app_id, reason: r.reason, changedAt: r.changed_at },
    ]),
  );
});

/** Postgres and PostgREST's ways of saying a table is not there (yet). */
export const NO_SUCH_TABLE = new Set(['42P01', 'PGRST205']);

/** The instance's own answers (`platform_settings`, phase 3), as an operator set them on /platform/apps. */
export interface PlatformSettings {
  /** Whether a partner may install an app from its manifest address alone, with no trusted catalog listing it. */
  manifestUrlInstalls: boolean;
  /** Whether a version a trusted catalog revokes is suspended in every firm on the next sync. */
  autoSuspendRevoked: boolean;
}

/**
 * The settings, React-cached per request. On an instance whose database has
 * not yet taken the catalog migration the table is missing, and the answer is
 * its defaults — that, or no row, and nothing else. Any other failure to read
 * it answers no to both, so an operator's "off" never turns back on because
 * one read failed.
 */
export const loadPlatformSettings = cache(async (): Promise<PlatformSettings> => {
  const { data, error } = await getSupabase()
    .from('platform_settings')
    .select('manifest_url_installs, auto_suspend_revoked')
    .limit(1)
    .maybeSingle();
  if (error) {
    if (NO_SUCH_TABLE.has(error.code ?? '')) return { manifestUrlInstalls: true, autoSuspendRevoked: true };
    console.error('[apps] platform_settings read failed:', error.message);
    return { manifestUrlInstalls: false, autoSuspendRevoked: false };
  }
  const row = data as { manifest_url_installs?: boolean; auto_suspend_revoked?: boolean } | null;
  return {
    manifestUrlInstalls: row?.manifest_url_installs !== false,
    autoSuspendRevoked: row?.auto_suspend_revoked !== false,
  };
});

/** Whether apps may be installed from a manifest address that no trusted catalog lists. */
export async function manifestUrlInstallsAllowed(): Promise<boolean> {
  return (await loadPlatformSettings()).manifestUrlInstalls;
}

export interface AppRevocation {
  appId: string;
  /** The versions that must not run; '*' for every version. */
  versions: string[];
  reason: string;
  catalogId: string | null;
}

/**
 * The versions the trusted catalogs revoke, by app id (`platform_app_policy`,
 * filled by the catalog refresh). React-cached per request.
 */
export const loadRevocations = cache(async (): Promise<Map<string, AppRevocation>> => {
  const { data, error } = await getSupabase()
    .from('platform_app_policy')
    .select('app_id, revoked_versions, revoked_reason, revoked_catalog_id')
    .neq('revoked_versions', '{}');
  if (error) {
    if (NO_SUCH_TABLE.has(error.code ?? '') || error.code === '42703') return new Map();
    throw new Error(`platform_app_policy read failed: ${error.message}`);
  }
  return new Map(
    ((data ?? []) as { app_id: string; revoked_versions: string[]; revoked_reason: string; revoked_catalog_id: string | null }[]).map((r) => [
      r.app_id,
      { appId: r.app_id, versions: r.revoked_versions, reason: r.revoked_reason, catalogId: r.revoked_catalog_id },
    ]),
  );
});
