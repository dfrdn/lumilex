/**
 * The operator's cross-tenant view of every firm.
 *
 * ── How this stays inside the tenancy model while crossing it ────────
 *
 * The enumeration is the only genuinely cross-tenant read, and it happens on
 * GLOBAL tables — `firms` and `firm_domains` — through the raw service-role
 * client, which is what those tables are for. Everything *inside* a firm is
 * then read through `getServiceDbForFirm(firm.id)`, exactly as any firm-scoped
 * caller would: the facade still pins each query to one firm, still throws on
 * an unregistered table, and the existing rules (`missingInvoiceSettings`,
 * `resolveFeatureFlags`) are called rather than re-derived.
 *
 * So this is N+1 by design, not by accident. A single unscoped sweep of `team`
 * and `firm_integrations` would be one round trip instead of three per firm,
 * and it would also be the first place in the codebase where a tenant table is
 * read with no firm in hand. The operator surface should have to name each
 * tenant it looks at; the loop is what makes it do so. At operator scale (tens
 * of firms, a handful of page loads a day) the cost is irrelevant.
 */
import { z } from 'zod';
import { getSupabase } from '@/lib/supabase';
import { getServiceDbForFirm } from '@/lib/tenancy/service-db';
import { resolveFeatureFlags, FEATURE_KEYS } from '@/lib/firm/features';
import type { FeatureKey } from '@/lib/firm/feature-shape';
import { findFirmInvoiceSettings, missingInvoiceSettings } from '@/lib/billing/firm-defaults';
import { firmConfigurationIssues } from '@/lib/platform/firm-issues';
import {
  brandingSchema,
  emailSchema,
  documentsSchema,
  apiLimitsSchema,
  agentLimitsSchema,
  type AgentLimits,
  type ApiLimits,
  type FirmBranding,
  type FirmSettings,
} from '@/lib/firm/config';
import type { ProvisionConfig } from '@/lib/provisioning/config';
import {
  provisionFirm,
  assertDomainUnclaimed,
  ProvisionError,
  type ProvisionResult,
} from '@/lib/provisioning/provision';

export interface OperatorFirmRow {
  id: string;
  slug: string;
  name: string;
  shortName: string;
  status: string;
  /** The host this firm's people and clients are sent to; null when unmapped. */
  primaryDomain: string | null;
  /** Every host that resolves to this firm, primary included. */
  domainCount: number;
  featuresEnabled: number;
  featuresTotal: number;
  /** false when the firm has no firm_invoice_settings row at all. */
  invoiceSettingsPresent: boolean;
  /** Human labels of the required invoice fields still blank or placeholder. */
  invoiceSettingsMissing: string[];
  activeTeamCount: number;
  activePartnerCount: number;
  createdAt: string;
  /** `settings.demo.enabled` — the public demo, which anyone can sign in to. */
  isDemo: boolean;
  /**
   * What is wrong with this tenant, in the words the operator needs. Empty
   * means nothing found. The rule is `firmConfigurationIssues` in
   * ./firm-issues.ts, which is pure and tested without a database.
   */
  issues: string[];
}

/**
 * Every firm, with enough per-firm state to tell a working tenant from a
 * half-provisioned one. Ordered by name.
 */
export async function listFirmsForOperator(): Promise<OperatorFirmRow[]> {
  const service = getSupabase();

  const [firmsRes, domainsRes] = await Promise.all([
    service
      .from('firms')
      .select('id, slug, name, short_name, status, created_at, settings')
      .order('name'),
    service.from('firm_domains').select('domain, firm_id, is_primary'),
  ]);

  if (firmsRes.error) throw new Error(`firms read failed: ${firmsRes.error.message}`);
  if (domainsRes.error) {
    throw new Error(`firm_domains read failed: ${domainsRes.error.message}`);
  }

  const domains = (domainsRes.data ?? []) as {
    domain: string;
    firm_id: string;
    is_primary: boolean;
  }[];

  const firms = (firmsRes.data ?? []) as {
    id: string;
    slug: string;
    name: string;
    short_name: string;
    status: string;
    created_at: string;
    settings: { demo?: { enabled?: unknown } } | null;
  }[];

  return Promise.all(
    firms.map(async (firm) => {
      const own = domains.filter((d) => d.firm_id === firm.id);

      const [flags, invoiceSettings, teamCount, partnerCount] = await Promise.all([
        resolveFeatureFlags(firm.id),
        findFirmInvoiceSettings(firm.id),
        activeTeamCount(firm.id),
        activeTeamCount(firm.id, 'partner'),
      ]);

      const base = {
        id: firm.id,
        slug: firm.slug,
        name: firm.name,
        shortName: firm.short_name,
        status: firm.status,
        primaryDomain: own.find((d) => d.is_primary)?.domain ?? null,
        domainCount: own.length,
        featuresEnabled: FEATURE_KEYS.filter((key) => flags[key]).length,
        featuresTotal: FEATURE_KEYS.length,
        invoiceSettingsPresent: invoiceSettings !== null,
        invoiceSettingsMissing: invoiceSettings ? missingInvoiceSettings(invoiceSettings) : [],
        activeTeamCount: teamCount,
        activePartnerCount: partnerCount,
        createdAt: firm.created_at,
      };

      return {
        ...base,
        isDemo: firm.settings?.demo?.enabled === true,
        issues: firmConfigurationIssues(base),
      };
    }),
  );
}

async function activeTeamCount(firmId: string, role?: string): Promise<number> {
  let query = getServiceDbForFirm(firmId)
    .from('team')
    .select('person_id', { count: 'exact', head: true })
    .eq('active', true);
  if (role) query = query.eq('role', role);
  const { count, error } = await query;

  if (error) throw new Error(`team count failed for ${firmId}: ${error.message}`);
  return count ?? 0;
}

// ── The write side ───────────────────────────────────────────────────
//
// Everything below writes a GLOBAL table — `firms` or `firm_domains` — which
// is why it lives in this file rather than beside the per-firm editors in
// firm-detail.ts. That module is scoped by `getServiceDbForFirm` and reaches
// for no raw client at all; this one is on the eslint allowlist, and keeping
// the raw client inside it is what stops the allowlist needing a third entry.
//
// None of these functions audit. The route does, because the audit row wants
// the operator, the request IP and the before/after values, and a helper that
// logged on its own would log twice the moment a route composed two of them.

/** A firm as the detail page's header renders it. Null when the id is unknown. */
export interface OperatorFirmIdentity {
  id: string;
  slug: string;
  name: string;
  shortName: string;
  status: string;
  createdAt: string;
  branding: FirmBranding;
  email: FirmSettings['email'];
  documents: FirmSettings['documents'];
  features: FirmSettings['features'];
  /** The firm's own API ceilings, or null when it runs on DEFAULT_API_LIMITS. */
  apiLimits: ApiLimits | null;
  /** The firm's own suggestions ceiling, or null when it runs on DEFAULT_PROPOSALS_PER_DAY. */
  agentLimits: AgentLimits | null;
}

/**
 * Every firm's id, cheaply.
 *
 * For an operator action that concerns all tenants at once rather than one:
 * granting or revoking operator access is the only such action today, and it
 * is audited into every firm's log through `logOperatorAuditAcrossFirms`
 * because a new operator is a new person who can read every tenant's
 * configuration. There is deliberately no sentinel "platform" firm to file it
 * under — see the note on `logOperatorAudit`.
 */
export async function allFirmIds(): Promise<string[]> {
  const { data, error } = await getSupabase().from('firms').select('id');
  if (error) throw new Error(`firms read failed: ${error.message}`);
  return (data ?? []).map((f) => f.id as string);
}

export async function findFirmForOperator(firmId: string): Promise<OperatorFirmIdentity | null> {
  const { data, error } = await getSupabase()
    .from('firms')
    .select('id, slug, name, short_name, status, created_at, branding, settings')
    .eq('id', firmId)
    .maybeSingle();

  if (error) throw new Error(`firms read failed: ${error.message}`);
  if (!data) return null;

  const settings = (data.settings ?? {}) as Record<string, unknown>;
  return {
    id: data.id as string,
    slug: data.slug as string,
    name: data.name as string,
    shortName: data.short_name as string,
    status: data.status as string,
    createdAt: data.created_at as string,
    branding: brandingSchema.parse(data.branding ?? {}),
    email: emailSchema.parse(settings.email ?? {}),
    documents: documentsSchema.parse(settings.documents ?? {}),
    features: z.record(z.string(), z.boolean()).parse(settings.features ?? {}),
    apiLimits: settings.apiLimits ? apiLimitsSchema.parse(settings.apiLimits) : null,
    agentLimits: settings.agents ? agentLimitsSchema.parse(settings.agents) : null,
  };
}

/**
 * Create a firm from the operator form.
 *
 * This is `scripts/provision-firm.ts`'s engine, unchanged and uncopied: the
 * same CHECK-pattern validation, the same domain-hijack refusal, the same
 * fill-what-is-absent idempotency, the same deliberately-incomplete invoice
 * row, the same integrations (the practice areas installed, the rest off), the same seed pack, the same first
 * admin with orphan cleanup. If this called anything else, the two front doors
 * would disagree about what a valid firm is.
 */
export async function provisionFirmForOperator(
  config: ProvisionConfig,
  operator: { authUserId: string; email: string; name: string | null },
  adminPassword?: string,
): Promise<ProvisionResult> {
  return provisionFirm(config, {
    db: getSupabase(),
    adminPassword,
    actor: { id: operator.authUserId, name: operator.name ?? operator.email },
  });
}

async function updateFirmRow(firmId: string, patch: Record<string, unknown>): Promise<void> {
  const { error } = await getSupabase().from('firms').update(patch).eq('id', firmId);
  if (error) throw new ProvisionError(`firms update failed: ${error.message}`);
}

/** The platform-facing label and the short name the document archive derives from. */
export async function updateFirmIdentity(
  firmId: string,
  values: { name: string; shortName: string },
): Promise<void> {
  await updateFirmRow(firmId, { name: values.name, short_name: values.shortName });
}

/**
 * The whole `branding` jsonb, merged over what is there and re-parsed through
 * `brandingSchema` — the loader's own schema, so nothing can be written that
 * `getFirmConfig` would read back as a default.
 */
export async function updateFirmBranding(
  firmId: string,
  input: unknown,
  current: FirmBranding,
): Promise<FirmBranding> {
  const merged = brandingSchema.parse({ ...current, ...(input as object) });
  await updateFirmRow(firmId, { branding: merged });
  return merged;
}

/**
 * One section of the `settings` jsonb, read-modify-written so a concurrent
 * shape we don't know about survives. The section itself is normalised through
 * its own schema before it lands.
 */
async function updateSettingsSection(
  firmId: string,
  section: 'email' | 'documents' | 'features' | 'apiLimits' | 'agents',
  value: unknown,
): Promise<void> {
  const db = getSupabase();
  const { data, error } = await db
    .from('firms')
    .select('settings')
    .eq('id', firmId)
    .maybeSingle();
  if (error) throw new ProvisionError(`firms read failed: ${error.message}`);
  if (!data) throw new ProvisionError(`Unknown firm: ${firmId}`);

  const settings = (data.settings ?? {}) as Record<string, unknown>;
  await updateFirmRow(firmId, { settings: { ...settings, [section]: value } });
}

export async function updateFirmEmailIdentity(
  firmId: string,
  input: unknown,
): Promise<FirmSettings['email']> {
  const parsed = emailSchema.parse(input);
  await updateSettingsSection(firmId, 'email', parsed);
  return parsed;
}

export async function updateFirmDocumentRoots(
  firmId: string,
  input: unknown,
): Promise<FirmSettings['documents']> {
  const parsed = documentsSchema.parse(input);
  await updateSettingsSection(firmId, 'documents', parsed);
  return parsed;
}

/**
 * The firm's ceilings on its own API (`settings.apiLimits`). Null returns it
 * to DEFAULT_API_LIMITS.
 */
export async function updateFirmApiLimits(firmId: string, input: unknown): Promise<ApiLimits | null> {
  const parsed = input === null ? null : apiLimitsSchema.parse(input);
  await updateSettingsSection(firmId, 'apiLimits', parsed);
  return parsed;
}

/**
 * How many suggestions each installed app's agents may file a Manila day
 * (`settings.agents`). The `agent_proposals_daily_cap` trigger reads it from
 * this row on every filing; null returns the firm to DEFAULT_PROPOSALS_PER_DAY.
 */
export async function updateFirmAgentLimits(firmId: string, input: unknown): Promise<AgentLimits | null> {
  const parsed = input === null ? null : agentLimitsSchema.parse(input);
  await updateSettingsSection(firmId, 'agents', parsed);
  return parsed;
}

/**
 * The entitlement half of the feature guard — `firms.settings.features`. Level
 * one of three; `lib/firm/features.ts` still decides whether the feature is
 * actually usable, and this only says what the firm is signed up for.
 *
 * An absent key means off, so turning one off deletes the key rather than
 * writing `false`: the map then reads the same way `entitlementMap()` writes it
 * at provisioning.
 */
export async function setFirmEntitlement(
  firmId: string,
  key: FeatureKey,
  entitled: boolean,
): Promise<Record<string, boolean>> {
  const firm = await findFirmForOperator(firmId);
  if (!firm) throw new ProvisionError(`Unknown firm: ${firmId}`);

  const next = { ...firm.features };
  if (entitled) next[key] = true;
  else delete next[key];

  await updateSettingsSection(firmId, 'features', next);
  return next;
}

/**
 * Suspend or reactivate a firm.
 *
 * Be honest about the blast radius: `status` is read in exactly one place today
 * — `forEachActiveFirm` in lib/tenancy/fan-out.ts — so suspending a firm stops
 * every cron fanning out to it (email sync, notifications, summaries, backfills)
 * and nothing else. It does NOT block sign-in, the portal, or any interactive
 * request; `proxy.ts` never reads it. The UI says so rather than implying a
 * kill switch this field is not.
 */
export async function setFirmStatus(
  firmId: string,
  status: 'active' | 'suspended',
): Promise<void> {
  await updateFirmRow(firmId, { status });
}

// ── Domains ──────────────────────────────────────────────────────────

export interface FirmDomainRow {
  domain: string;
  isPrimary: boolean;
}

export async function listFirmDomains(firmId: string): Promise<FirmDomainRow[]> {
  const { data, error } = await getSupabase()
    .from('firm_domains')
    .select('domain, is_primary')
    .eq('firm_id', firmId)
    .order('domain');
  if (error) throw new ProvisionError(`firm_domains read failed: ${error.message}`);
  return (data ?? []).map((r) => ({ domain: r.domain as string, isPrimary: r.is_primary === true }));
}

/**
 * Add a host to a firm. The hijack refusal is the provisioning path's own
 * `assertDomainUnclaimed` — a host resolves to a firm before anyone has
 * authenticated, so taking one from another firm would serve that firm's
 * branding and sign-in under this name.
 *
 * The first domain a firm gets becomes its primary; after that the operator
 * promotes one deliberately.
 */
export async function addFirmDomain(firmId: string, domain: string): Promise<FirmDomainRow> {
  const db = getSupabase();
  const host = domain.trim().toLowerCase();
  await assertDomainUnclaimed(db, host, { firmId });

  const existing = await listFirmDomains(firmId);
  if (existing.some((d) => d.domain === host)) {
    return existing.find((d) => d.domain === host)!;
  }

  const isPrimary = !existing.some((d) => d.isPrimary);
  const { error } = await db
    .from('firm_domains')
    .insert({ domain: host, firm_id: firmId, is_primary: isPrimary });
  if (error) throw new ProvisionError(`firm_domains insert failed: ${error.message}`);

  return { domain: host, isPrimary };
}

/**
 * Remove a host from a firm.
 *
 * Refuses to remove the primary while the firm has other hosts: dropping it
 * would leave the firm with domains but no front door, and silently promoting
 * one of the others would be this function choosing which hostname a firm's
 * clients see. Promote first, then remove. Removing the only domain is allowed
 * — the firm then has none, which the firms list flags.
 */
export async function removeFirmDomain(firmId: string, domain: string): Promise<void> {
  const host = domain.trim().toLowerCase();
  const rows = await listFirmDomains(firmId);
  const row = rows.find((d) => d.domain === host);
  if (!row) throw new ProvisionError(`"${host}" is not one of this firm's domains.`);

  if (row.isPrimary && rows.length > 1) {
    throw new ProvisionError(
      `"${host}" is this firm's primary host and it has ${rows.length - 1} other domain(s).\n` +
        'Make one of those primary first — removing the primary would leave the firm with ' +
        'hosts but no front door, and picking the replacement is not this action\'s call.',
    );
  }

  const { error } = await getSupabase()
    .from('firm_domains')
    .delete()
    .eq('firm_id', firmId)
    .eq('domain', host);
  if (error) throw new ProvisionError(`firm_domains delete failed: ${error.message}`);
}

/**
 * Promote a host to primary.
 *
 * `firm_domains_one_primary` is a partial unique index, so the old primary is
 * cleared first and the new one set second — two statements, because PostgREST
 * has no transaction. If the second fails the firm is briefly left with no
 * primary, which `firmBaseUrl()` handles by falling back to the platform URL
 * and which the firms list flags. That is a recoverable state; a unique
 * violation from setting both at once is not.
 */
export async function setPrimaryFirmDomain(firmId: string, domain: string): Promise<void> {
  const host = domain.trim().toLowerCase();
  const rows = await listFirmDomains(firmId);
  if (!rows.some((d) => d.domain === host)) {
    throw new ProvisionError(`"${host}" is not one of this firm's domains.`);
  }

  const db = getSupabase();
  const { error: clearErr } = await db
    .from('firm_domains')
    .update({ is_primary: false })
    .eq('firm_id', firmId)
    .eq('is_primary', true);
  if (clearErr) throw new ProvisionError(`firm_domains update failed: ${clearErr.message}`);

  const { error } = await db
    .from('firm_domains')
    .update({ is_primary: true })
    .eq('firm_id', firmId)
    .eq('domain', host);
  if (error) throw new ProvisionError(`firm_domains update failed: ${error.message}`);
}

// ── The instance's block list ────────────────────────────────────────
//
// `platform_app_policy` is global: a block is a fact about this instance, so
// it is written here with the other global-table writes. Read for the guard by
// lib/apps/instance-policy.ts.

export interface AppBlockRow {
  appId: string;
  blocked: boolean;
  reason: string;
  changedAt: string;
  /** The versions a trusted catalog revokes ('*' for all), and why. Written only by the catalog refresh. */
  revokedVersions: string[];
  revokedReason: string;
}

export async function listAppPolicy(): Promise<AppBlockRow[]> {
  const { data, error } = await getSupabase()
    .from('platform_app_policy')
    .select('app_id, blocked, reason, changed_at, revoked_versions, revoked_reason')
    .order('app_id');
  if (error) throw new Error(`platform_app_policy read failed: ${error.message}`);
  type Row = { app_id: string; blocked: boolean; reason: string; changed_at: string; revoked_versions: string[]; revoked_reason: string };
  return ((data ?? []) as Row[]).map((r) => ({
    appId: r.app_id,
    blocked: r.blocked,
    reason: r.reason,
    changedAt: r.changed_at,
    revokedVersions: r.revoked_versions ?? [],
    revokedReason: r.revoked_reason ?? '',
  }));
}

/** Block or unblock an app on this instance. Uninstalling stays open either way. */
export async function setAppBlocked(
  appId: string,
  blocked: boolean,
  reason: string,
  operatorAuthUserId: string,
): Promise<void> {
  const { error } = await getSupabase()
    .from('platform_app_policy')
    .upsert(
      { app_id: appId, blocked, reason, changed_by: operatorAuthUserId, changed_at: new Date().toISOString() },
      { onConflict: 'app_id' },
    );
  if (error) throw new Error(`platform_app_policy write failed: ${error.message}`);
}

// ── Trusted catalogs and the instance's own settings ─────────────────
//
// `platform_catalogs`, `platform_catalog_cache` and `platform_settings` are
// global (20261208_app_catalogs.sql), like the block list. The operator adds,
// switches and removes catalogs and sets the two switches; the catalog cron
// (lib/apps/catalog-refresh.ts) stores what it verified and the versions the
// catalogs revoke. Read by lib/apps/catalog-store.ts and instance-policy.ts.

export interface NewCatalog {
  name: string;
  url: string;
  publicKeys: { kid: string; ed25519_spki_b64: string }[];
}

export async function addCatalog(input: NewCatalog, operatorAuthUserId: string): Promise<{ id: string }> {
  const { data, error } = await getSupabase()
    .from('platform_catalogs')
    .insert({ name: input.name, url: input.url, public_keys: input.publicKeys, added_by: operatorAuthUserId })
    .select('id')
    .single();
  if (error) {
    if (error.code === '23505') throw new CatalogConflict('That catalog is already trusted.');
    throw new Error(`platform_catalogs insert failed: ${error.message}`);
  }
  return { id: data.id as string };
}

export class CatalogConflict extends Error {}

/** Removing a catalog takes its cache with it; installs it listed keep running, with their provenance cleared. */
export async function removeCatalog(catalogId: string): Promise<boolean> {
  const { data, error } = await getSupabase().from('platform_catalogs').delete().eq('id', catalogId).select('id');
  if (error) throw new Error(`platform_catalogs delete failed: ${error.message}`);
  return (data ?? []).length === 1;
}

/**
 * Replace a catalog's pinned keys: how an operator follows a rotation (pin the
 * new kid before its maintainers sign with it, drop the old one after). The
 * sequence, the cached copy and every install's provenance stay as they are,
 * so rollback protection holds across the rotation. Answers the kids before.
 */
export async function setCatalogKeys(
  catalogId: string,
  keys: { kid: string; ed25519_spki_b64: string }[],
): Promise<{ kids: string[] } | null> {
  const db = getSupabase();
  const { data: before, error: readError } = await db.from('platform_catalogs').select('public_keys').eq('id', catalogId).maybeSingle();
  if (readError) throw new Error(`platform_catalogs read failed: ${readError.message}`);
  if (!before) return null;
  const { data, error } = await db.from('platform_catalogs').update({ public_keys: keys }).eq('id', catalogId).select('id');
  if (error) throw new Error(`platform_catalogs update failed: ${error.message}`);
  if ((data ?? []).length !== 1) return null;
  return { kids: ((before.public_keys as { kid: string }[] | null) ?? []).map((k) => k.kid) };
}

export async function setCatalogEnabled(catalogId: string, enabled: boolean): Promise<boolean> {
  const { data, error } = await getSupabase().from('platform_catalogs').update({ enabled }).eq('id', catalogId).select('id');
  if (error) throw new Error(`platform_catalogs update failed: ${error.message}`);
  return (data ?? []).length === 1;
}

export async function setPlatformSettings(
  patch: { manifestUrlInstalls?: boolean; autoSuspendRevoked?: boolean },
  operatorAuthUserId: string,
): Promise<void> {
  const { error } = await getSupabase()
    .from('platform_settings')
    .upsert({
      id: true,
      ...(patch.manifestUrlInstalls !== undefined ? { manifest_url_installs: patch.manifestUrlInstalls } : {}),
      ...(patch.autoSuspendRevoked !== undefined ? { auto_suspend_revoked: patch.autoSuspendRevoked } : {}),
      changed_by: operatorAuthUserId,
      changed_at: new Date().toISOString(),
    }, { onConflict: 'id' });
  if (error) throw new Error(`platform_settings write failed: ${error.message}`);
}

/**
 * Store a catalog the refresh verified. The sequence only moves forward: the
 * write is conditional on the sequence the refresh read, so two refreshes at
 * once store one catalog, never an older one over a newer. The sequence and
 * the cache are written in one transaction (`store_verified_catalog`), so a
 * failed cache write never leaves the catalog refused as a rollback.
 */
export async function storeVerifiedCatalog(
  catalogId: string,
  readSequence: number,
  verified: { body: unknown; sha256: string; sequence: number; expiresAt: string; kid: string },
): Promise<boolean> {
  const { data, error } = await getSupabase().rpc('store_verified_catalog', {
    p_catalog_id: catalogId,
    p_read_sequence: readSequence,
    p_body: verified.body,
    p_sha256: verified.sha256,
    p_sequence: verified.sequence,
    p_expires_at: verified.expiresAt,
    p_kid: verified.kid,
  });
  if (error) throw new Error(`store_verified_catalog failed: ${error.message}`);
  return data === true;
}

/** Note a refresh: a good one clears the last error, a refused one says why. The cache is never touched. */
export async function noteCatalogCheck(catalogId: string, problem: string | null): Promise<void> {
  const { error } = await getSupabase()
    .from('platform_catalogs')
    .update({ last_checked_at: new Date().toISOString(), last_error: problem ? problem.slice(0, 300) : null })
    .eq('id', catalogId);
  if (error) throw new Error(`platform_catalogs update failed: ${error.message}`);
}

/**
 * Make `platform_app_policy`'s revocations exactly these: the apps named get
 * their versions, reason and catalog; every other row's revocation is cleared.
 * The block columns are never written here.
 */
export async function setRevokedVersions(
  revocations: ReadonlyMap<string, { versions: string[]; reason: string; catalogId: string }>,
): Promise<void> {
  const db = getSupabase();
  const { data, error } = await db.from('platform_app_policy').select('app_id, revoked_versions').neq('revoked_versions', '{}');
  if (error) throw new Error(`platform_app_policy read failed: ${error.message}`);
  for (const r of (data ?? []) as { app_id: string }[]) {
    if (revocations.has(r.app_id)) continue;
    const { error: clearError } = await db.from('platform_app_policy')
      .update({ revoked_versions: [], revoked_reason: '', revoked_catalog_id: null }).eq('app_id', r.app_id);
    if (clearError) throw new Error(`platform_app_policy update failed: ${clearError.message}`);
  }
  for (const [appId, r] of revocations) {
    const { error: upsertError } = await db.from('platform_app_policy').upsert(
      { app_id: appId, revoked_versions: r.versions, revoked_reason: r.reason.slice(0, 300), revoked_catalog_id: r.catalogId },
      { onConflict: 'app_id' },
    );
    if (upsertError) throw new Error(`platform_app_policy write failed: ${upsertError.message}`);
  }
}

// ── The agents connected apps bring ──────────────────────────────────
//
// `agents` is global, and an app's agent needs a row there for its runs'
// ledger (agent_runs.agent_id is NOT NULL with an FK to it). The row holds
// only what the app's published manifest says — its name and description,
// manifest-derived and firm-free — under `app:<appId>:<key>`, and the platform
// ceiling `propose`. Which firm installed it, and what that firm decided, live
// in the tenant table `installation_agents` (lib/agents/app-agents.ts).
//
// Written on install, approval, re-consent and a manifest refresh. A later
// manifest renames the row; it never resets the ceiling, so an agent an
// operator switched off stays off whoever installs it next.

export async function upsertAppAgent(agentId: string, spec: { name: string; description: string }): Promise<void> {
  const db = getSupabase();
  const { error: insertError } = await db
    .from('agents')
    .upsert({ id: agentId, name: spec.name, description: spec.description, autonomy: 'propose' }, { onConflict: 'id', ignoreDuplicates: true });
  if (insertError) throw new Error(`agents insert failed: ${insertError.message}`);
  const { error } = await db.from('agents').update({ name: spec.name, description: spec.description }).eq('id', agentId);
  if (error) throw new Error(`agents update failed: ${error.message}`);
}
