import type { SupabaseClient } from '@supabase/supabase-js';

/*
 * The instance's two app settings (`platform_settings`) are global, and the
 * catalog probes change them. What they were before is written into the name
 * of the probe's own fixture catalog, in the same insert that creates it and
 * before either setting is touched, so a teardown in a fresh process — the
 * opening one after a run that was killed — still finds it and puts them back.
 * Kept in memory, it was lost with the process that changed them.
 */

export interface InstanceSettings {
  manifest_url_installs: boolean;
  auto_suspend_revoked: boolean;
}

const MARK = /\[settings (\d)(\d)\]$/;

/** The settings as they are now; a missing row reads as the migration's defaults. */
export async function readInstanceSettings(service: SupabaseClient): Promise<InstanceSettings> {
  const { data, error } = await service.from('platform_settings').select('manifest_url_installs, auto_suspend_revoked').eq('id', true).maybeSingle();
  if (error) throw new Error(`platform_settings read failed: ${error.message}`);
  return (data as InstanceSettings | null) ?? { manifest_url_installs: true, auto_suspend_revoked: true };
}

/** A fixture catalog's name, carrying the settings to put back. */
export function nameWithSettings(name: string, s: InstanceSettings): string {
  return `${name} [settings ${s.manifest_url_installs ? 1 : 0}${s.auto_suspend_revoked ? 1 : 0}]`;
}

export function settingsFromName(name: string): InstanceSettings | null {
  const m = MARK.exec(name);
  return m ? { manifest_url_installs: m[1] === '1', auto_suspend_revoked: m[2] === '1' } : null;
}

/** Put the settings back from the fixture catalog at `url`, if a run left one. Call before deleting it. */
export async function restoreInstanceSettings(service: SupabaseClient, url: string): Promise<void> {
  const { data, error } = await service.from('platform_catalogs').select('name').eq('url', url).maybeSingle();
  if (error) throw new Error(`platform_catalogs read failed: ${error.message}`);
  const before = data ? settingsFromName(data.name as string) : null;
  if (!before) return;
  const { error: writeError } = await service.from('platform_settings').upsert({ id: true, ...before }, { onConflict: 'id' });
  if (writeError) throw new Error(`restoring platform_settings failed: ${writeError.message}`);
}
