import { cache } from 'react';
import { getServiceDbForFirm } from '@/lib/tenancy/service-db';
import type { Disclosure } from './manifest';
import type { InstallationStatus } from './install-rule';
import type { VerifiedSnapshot } from './catalog-provenance';

/*
 * A firm's installed apps (`app_installations`, deny-by-default). Read through
 * the firm-scoped service client after the session, never through a JWT.
 * Written only by apply_app_change (lib/apps/apply.ts).
 */

export interface InstallationRow {
  id: string;
  appId: string;
  kind: 'builtin' | 'internal' | 'connected' | 'content';
  status: Exclude<InstallationStatus, 'none'>;
  origin: 'consent' | 'provisioned' | 'migrated';
  grantedDisclosures: Disclosure[] | null;
  installedBy: string | null;
  requestedBy: string | null;
  installedAt: string;
  /** What an internal (or later, connected) app may do over the API. */
  grantedScopes: string[];
  webhookHosts: string[];
  eventTypes: string[];
  /** The account an internal or connected app acts as (service_accounts.id). */
  serviceAccountId: string | null;
  /** Why it is suspended, when it is. */
  suspendedReason: string | null;
  /** The trusted catalog that listed what was approved, and its review of that digest (phase 3). */
  catalogId: string | null;
  verified: VerifiedSnapshot | null;
  /** A connected app's manifest as approved, and what was pinned with it. Null for every other kind. */
  connected: {
    manifest: unknown;
    manifestUrl: string;
    manifestSha256: string;
    clientJwks: unknown;
    redirectUris: string[];
    principalMode: 'service' | 'delegate' | 'both';
    /** A newer manifest that reaches further, waiting for a partner. */
    pendingManifest: unknown | null;
    pendingManifestSha256: string | null;
    lastCheckedAt: string | null;
  } | null;
}

export const INSTALLATION_COLUMNS =
  'id, app_id, kind, status, origin, granted_disclosures, installed_by, requested_by, installed_at, '
  + 'granted_scopes, webhook_hosts, event_types, service_account_id, manifest, manifest_url, manifest_sha256, '
  + 'client_jwks, redirect_uris, principal_mode, pending_manifest, pending_manifest_sha256, last_manifest_check_at, '
  + 'suspended_reason, catalog_id, verified';

export function toInstallation(r: Record<string, unknown>): InstallationRow {
  return {
    id: r.id as string,
    appId: r.app_id as string,
    kind: r.kind as InstallationRow['kind'],
    status: r.status as InstallationRow['status'],
    origin: r.origin as InstallationRow['origin'],
    grantedDisclosures: (r.granted_disclosures as Disclosure[] | null) ?? null,
    installedBy: (r.installed_by as string | null) ?? null,
    requestedBy: (r.requested_by as string | null) ?? null,
    installedAt: r.installed_at as string,
    grantedScopes: (r.granted_scopes as string[] | null) ?? [],
    webhookHosts: (r.webhook_hosts as string[] | null) ?? [],
    eventTypes: (r.event_types as string[] | null) ?? [],
    serviceAccountId: (r.service_account_id as string | null) ?? null,
    suspendedReason: (r.suspended_reason as string | null) ?? null,
    catalogId: (r.catalog_id as string | null) ?? null,
    verified: (r.verified as VerifiedSnapshot | null) ?? null,
    connected: r.kind === 'connected' && r.manifest && r.manifest_url
      ? {
          manifest: r.manifest,
          manifestUrl: r.manifest_url as string,
          manifestSha256: (r.manifest_sha256 as string | null) ?? '',
          clientJwks: r.client_jwks ?? null,
          redirectUris: (r.redirect_uris as string[] | null) ?? [],
          principalMode: ((r.principal_mode as string | null) ?? 'service') as 'service' | 'delegate' | 'both',
          pendingManifest: r.pending_manifest ?? null,
          pendingManifestSha256: (r.pending_manifest_sha256 as string | null) ?? null,
          lastCheckedAt: (r.last_manifest_check_at as string | null) ?? null,
        }
      : null,
  };
}

/** Every live (not removed) installation of the firm, by app id. React-cached per request. */
export const loadLiveInstallations = cache(async (firmId: string): Promise<Map<string, InstallationRow>> => {
  const { data, error } = await getServiceDbForFirm(firmId)
    .from('app_installations')
    .select(INSTALLATION_COLUMNS)
    .neq('status', 'removed');
  if (error) throw new Error(`app_installations read failed: ${error.message}`);
  return new Map(((data ?? []) as unknown as Record<string, unknown>[]).map((r) => [r.app_id as string, toInstallation(r)]));
});
