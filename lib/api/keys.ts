import { getServiceDbForFirm } from '@/lib/tenancy/service-db';
import { fetchAllRows } from '@/lib/supabase-paginate';
import { mintToken } from './tokens';
import { MAX_KEY_DAYS, ROTATION_OVERLAP_HOURS } from './keys-rule';

/*
 * An internal app's API keys (`api_tokens` of kind `api_key`), read and
 * written through the firm-scoped service client after the session. The raw
 * key exists only in the response that creates it; what is stored is its
 * hash, and what is shown afterwards is its first 16 characters.
 */

export interface ApiKeyRow {
  id: string;
  name: string | null;
  prefix: string;
  scopes: string[];
  createdBy: string | null;
  createdAt: string;
  expiresAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
  revokedBy: string | null;
}

const KEY_COLUMNS = 'id, name, token_prefix, scopes, created_by, created_at, expires_at, last_used_at, revoked_at, revoked_by';

function toKey(r: Record<string, unknown>): ApiKeyRow {
  return {
    id: r.id as string,
    name: (r.name as string | null) ?? null,
    prefix: r.token_prefix as string,
    scopes: (r.scopes as string[]) ?? [],
    createdBy: (r.created_by as string | null) ?? null,
    createdAt: r.created_at as string,
    expiresAt: r.expires_at as string,
    lastUsedAt: (r.last_used_at as string | null) ?? null,
    revokedAt: (r.revoked_at as string | null) ?? null,
    revokedBy: (r.revoked_by as string | null) ?? null,
  };
}

/** The installation a key route names, in this firm only: another firm's id reads as absent. */
export async function loadKeyInstallation(firmId: string, installationId: string): Promise<{
  id: string;
  appId: string;
  kind: string;
  status: string;
  grantedScopes: string[];
  serviceAccountId: string | null;
} | null> {
  if (!/^[0-9a-f-]{36}$/i.test(installationId)) return null;
  const { data, error } = await getServiceDbForFirm(firmId)
    .from('app_installations')
    .select('id, app_id, kind, status, granted_scopes, service_account_id')
    .eq('id', installationId)
    .maybeSingle();
  if (error) throw new Error(`app_installations read failed: ${error.message}`);
  if (!data) return null;
  return {
    id: data.id as string,
    appId: data.app_id as string,
    kind: data.kind as string,
    status: data.status as string,
    grantedScopes: (data.granted_scopes as string[] | null) ?? [],
    serviceAccountId: (data.service_account_id as string | null) ?? null,
  };
}

/** Whether `id` is one of this firm's install requests (so a key route can say "not installed" rather than "no such thing"). */
export async function isRequestOfFirm(firmId: string, id: string): Promise<boolean> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return false;
  const { data } = await getServiceDbForFirm(firmId).from('app_install_requests').select('id').eq('id', id).maybeSingle();
  return !!data;
}

export async function listKeys(firmId: string, installationId: string): Promise<ApiKeyRow[]> {
  const { data, error } = await getServiceDbForFirm(firmId)
    .from('api_tokens')
    .select(KEY_COLUMNS)
    .eq('installation_id', installationId)
    .eq('kind', 'api_key')
    .order('created_at', { ascending: false })
    .limit(100);
  if (error) throw new Error(`api_tokens read failed: ${error.message}`);
  return ((data ?? []) as Record<string, unknown>[]).map(toKey);
}

export interface CreatedKey {
  key: ApiKeyRow;
  /** The key itself. Returned once, in the response that made it; never stored. */
  raw: string;
}

export async function createKey(input: {
  firmId: string;
  installationId: string;
  principalId: string;
  name: string;
  scopes: string[];
  expiresInDays: number;
  createdBy: string;
}): Promise<CreatedKey> {
  const minted = mintToken('api_key');
  const now = new Date();
  const days = Math.min(Math.max(1, Math.floor(input.expiresInDays)), MAX_KEY_DAYS);
  const expires = new Date(now.getTime() + days * 24 * 60 * 60 * 1000);
  const { data, error } = await getServiceDbForFirm(input.firmId)
    .from('api_tokens')
    .insert({
      firm_id: input.firmId,
      installation_id: input.installationId,
      principal_id: input.principalId,
      kind: 'api_key',
      token_hash: minted.hash,
      token_prefix: minted.prefix,
      scopes: input.scopes,
      name: input.name,
      created_by: input.createdBy,
      created_at: now.toISOString(),
      expires_at: expires.toISOString(),
    })
    .select(KEY_COLUMNS)
    .single();
  if (error) throw new Error(`api key insert failed: ${error.message}`);
  return { key: toKey(data as Record<string, unknown>), raw: minted.raw };
}

/** Revoke one key now. Returns the key as it now stands, or null when it is not this installation's. */
export async function revokeKey(firmId: string, installationId: string, keyId: string, by: string): Promise<ApiKeyRow | null> {
  if (!/^[0-9a-f-]{36}$/i.test(keyId)) return null;
  const db = getServiceDbForFirm(firmId);
  const { data: existing } = await db
    .from('api_tokens')
    .select(KEY_COLUMNS)
    .eq('id', keyId)
    .eq('installation_id', installationId)
    .eq('kind', 'api_key')
    .maybeSingle();
  if (!existing) return null;
  if (existing.revoked_at) return toKey(existing as Record<string, unknown>);
  const { data, error } = await db
    .from('api_tokens')
    .update({ revoked_at: new Date().toISOString(), revoked_by: by, revoked_reason: 'Revoked by a person.' })
    .eq('id', keyId)
    .select(KEY_COLUMNS)
    .single();
  if (error) throw new Error(`api key revoke failed: ${error.message}`);
  return toKey(data as Record<string, unknown>);
}

/**
 * Keep a replaced key working for a day, so the systems using it can switch.
 * The key's own expiry still wins when it is sooner.
 */
export async function expireKeySoon(firmId: string, installationId: string, keyId: string): Promise<ApiKeyRow | null> {
  const db = getServiceDbForFirm(firmId);
  const { data: existing } = await db
    .from('api_tokens')
    .select(KEY_COLUMNS)
    .eq('id', keyId)
    .eq('installation_id', installationId)
    .eq('kind', 'api_key')
    .is('revoked_at', null)
    .maybeSingle();
  if (!existing) return null;
  const soon = new Date(Date.now() + ROTATION_OVERLAP_HOURS * 60 * 60 * 1000);
  if (new Date(existing.expires_at as string) <= soon) return toKey(existing as Record<string, unknown>);
  const { data, error } = await db
    .from('api_tokens')
    .update({ expires_at: soon.toISOString() })
    .eq('id', keyId)
    .select(KEY_COLUMNS)
    .single();
  if (error) throw new Error(`api key expiry failed: ${error.message}`);
  return toKey(data as Record<string, unknown>);
}

/** Revoke every live key of an installation (it was removed). */
export async function revokeInstallationKeys(firmId: string, installationId: string, by: string, reason: string): Promise<void> {
  const { error } = await getServiceDbForFirm(firmId)
    .from('api_tokens')
    .update({ revoked_at: new Date().toISOString(), revoked_by: by, revoked_reason: reason })
    .eq('installation_id', installationId)
    .is('revoked_at', null);
  if (error) throw new Error(`api key revoke failed: ${error.message}`);
}

export interface UsageBucket {
  /** The hour, ISO. */
  hour: string;
  calls: number;
  errors: number;
}

/** Calls and errors per hour over the last week, across the installation's keys. */
export async function loadUsage(firmId: string, keyIds: readonly string[], days = 7): Promise<UsageBucket[]> {
  if (keyIds.length === 0) return [];
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
  const db = getServiceDbForFirm(firmId);
  const rows = await fetchAllRows<{ minute: string; route: string; token_id: string; calls: number; errors: number }>((from, to) =>
    db.from('api_usage_minute')
      .select('minute, route, token_id, calls, errors')
      .in('token_id', [...keyIds].slice(0, 100))
      .gte('minute', since)
      .order('minute', { ascending: true })
      .order('token_id', { ascending: true })
      .order('route', { ascending: true })
      .range(from, to));
  const byHour = new Map<string, UsageBucket>();
  for (const r of rows) {
    const d = new Date(r.minute);
    d.setUTCMinutes(0, 0, 0);
    const hour = d.toISOString();
    const b = byHour.get(hour) ?? { hour, calls: 0, errors: 0 };
    b.calls += r.calls;
    b.errors += r.errors;
    byHour.set(hour, b);
  }
  return [...byHour.values()];
}
