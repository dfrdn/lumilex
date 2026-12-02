import { randomUUID } from 'node:crypto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { createServiceAccount } from '../lib/api/service-accounts';
import { createKey } from '../lib/api/keys';
import { mintSessionFor } from '../lib/auth/mint-session';
import { internalConsentDocument, internalDisclosure, type InternalAppSpec, type ServiceRole } from '../lib/apps/internal';
import type { Scope } from '../lib/apps/scopes';
import { installForProbe } from './probe-install';

/**
 * Fixtures for the public API (RFC 0001 phase 1b): an internal app installed
 * the way apply_app_change installs one, the service account it acts as, and a
 * key for it. The probes that attack the API from outside (storage, apps) and
 * the one that checks the account under RLS (rls) share these, so a firm's
 * app is set up one way everywhere.
 *
 * The account and the key are made by the app's own lib/api/service-accounts.ts
 * and lib/api/keys.ts, and the session by lib/auth/mint-session.ts, so a probe
 * tests the shape the app makes rather than a copy of it. The actor is the
 * system: nobody consented, a probe did.
 */

export interface ProbeApiApp {
  appId: string;
  installationId: string;
  serviceAccountId: string;
  authUserId: string;
  /** The raw key, for an Authorization header. */
  key: string;
  keyId: string;
}

/** Entitle and register `api_access`, then install the Developer API. */
export async function installDeveloperApiForProbe(db: SupabaseClient, firmId: string, actorName = 'probe'): Promise<void> {
  const { data: firm, error } = await db.from('firms').select('settings').eq('id', firmId).single();
  if (error) throw new Error(`installDeveloperApiForProbe: firms read failed: ${error.message}`);
  const settings = (firm?.settings ?? {}) as { features?: Record<string, boolean> };
  await db.from('firms').update({ settings: { ...settings, features: { ...(settings.features ?? {}), api_access: true } } }).eq('id', firmId);
  await db.from('firm_integrations').upsert(
    { firm_id: firmId, feature: 'api_access', enabled: false, config: {} },
    { onConflict: 'firm_id,feature', ignoreDuplicates: true },
  );
  await installForProbe(db, firmId, 'api_access', actorName);
}

export async function createApiAppForProbe(
  db: SupabaseClient,
  firmId: string,
  opts: {
    name: string; role: ServiceRole; scopes: Scope[]; actorName?: string; keyScopes?: Scope[];
    /** Phase 1c: the hosts and events the app's consent names. */
    webhookHosts?: string[]; eventTypes?: string[];
  },
): Promise<ProbeApiApp> {
  const spec: InternalAppSpec = {
    name: opts.name, scopes: [...opts.scopes].sort(), role: opts.role,
    disclosure: 'A probe of the public API; nothing leaves the test instance.',
    webhookHosts: [...(opts.webhookHosts ?? [])].sort(), eventTypes: [...(opts.eventTypes ?? [])].sort(),
  };
  const appId = `internal.${randomUUID()}`;
  const { data: installationId, error } = await db.rpc('apply_app_change', {
    p_firm_id: firmId,
    p_effect: 'install',
    p_app_ids: [appId],
    p_feature: null,
    p_expected: { installation: 'none' },
    p_install: {
      kind: 'internal', origin: 'provisioned', app_version: 'internal',
      granted_disclosures: [internalDisclosure(spec)], granted_scopes: spec.scopes,
      webhook_hosts: spec.webhookHosts, event_types: spec.eventTypes,
    },
    p_consent: { action: 'provisioned', actor_type: 'system', actor_name: opts.actorName ?? 'probe', consent: internalConsentDocument(spec) },
    p_request_id: null,
  });
  if (error) throw new Error(`createApiAppForProbe: apply_app_change failed: ${error.message}`);

  const serviceAccountId = await createServiceAccount(
    firmId, installationId as string, { kind: 'service', role: opts.role, name: `${opts.name} (app)` }, 'probe',
  );
  const { data: account, error: saError } = await db.from('service_accounts').select('auth_user_id').eq('id', serviceAccountId).single();
  if (saError || !account) throw new Error(`createApiAppForProbe: service account read failed: ${saError?.message}`);
  await db.from('app_installations').update({ service_account_id: serviceAccountId }).eq('id', installationId);

  const minted = await mintKeyForProbe(firmId, installationId as string, serviceAccountId, opts.keyScopes ?? spec.scopes);
  return { appId, installationId: installationId as string, serviceAccountId, authUserId: account.auth_user_id as string, ...minted };
}

export async function mintKeyForProbe(
  firmId: string,
  installationId: string,
  principalId: string,
  scopes: readonly string[],
): Promise<{ key: string; keyId: string }> {
  const created = await createKey({
    firmId, installationId, principalId, name: 'probe key', scopes: [...scopes], expiresInDays: 1, createdBy: 'probe',
  });
  return { key: created.raw, keyId: created.key.id };
}

/** A session as the service account, minted the way principal-session.ts mints one: a client under RLS. */
export async function signInAsServiceAccount(
  url: string,
  anonKey: string,
  authUserId: string,
): Promise<{ client: SupabaseClient; accessToken: string; refreshToken: string }> {
  const session = await mintSessionFor(authUserId);
  if (!session) throw new Error('signInAsServiceAccount: no session could be minted');
  const client = createClient(url, anonKey, {
    global: { headers: { Authorization: `Bearer ${session.access_token}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return { client, accessToken: session.access_token, refreshToken: session.refresh_token };
}

/**
 * The auth users of every service account in these firms. A firm's deletion
 * cascades to its service_accounts rows but cannot reach auth.users, so a
 * probe's teardown deletes these first.
 */
export async function removeServiceAccountsForProbe(db: SupabaseClient, firmIds: readonly string[]): Promise<void> {
  if (firmIds.length === 0) return;
  const { data } = await db.from('service_accounts').select('auth_user_id').in('firm_id', [...firmIds]);
  // A key keeps its account (the FK does not cascade: accounts are deactivated, not deleted), so keys first.
  await db.from('api_tokens').delete().in('firm_id', [...firmIds]);
  for (const r of (data ?? []) as { auth_user_id: string }[]) {
    const { error } = await db.auth.admin.deleteUser(r.auth_user_id);
    if (error) throw new Error(`removeServiceAccountsForProbe: ${error.message}`);
  }
}
