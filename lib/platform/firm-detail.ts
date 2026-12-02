/**
 * The operator's view *inside* one firm, and the writes that go with it.
 *
 * Everything here is a TENANT table — `firm_invoice_settings`, `firm_integrations`
 * — so everything here goes through `getServiceDbForFirm(firmId)`. This module
 * imports no raw client and is deliberately not on the eslint allowlist: the
 * cross-tenant half of the operator surface is `firms.ts` and it is the only
 * half that needs to be. An operator editing a firm is doing firm-scoped work
 * with an unusual identity, not cross-tenant work.
 *
 * The rules are borrowed, never restated:
 *
 *   - `missingInvoiceSettings()` defines "incomplete" and billing already fails
 *     loudly on exactly that list, so the form shows exactly that list.
 *   - `evaluateFeature()` — the pure core of the guard in lib/firm/features.ts,
 *     the same one `resolveFeature` and `resolveFeatureFlags` run — is the
 *     authority on whether a feature is usable. The
 *     UI shows its `reason`, not a guess derived from the toggle.
 *   - `sealSecretBag` / `openSecretBag` are the only way credentials move. A
 *     stored secret is never rendered back — the operator learns only whether
 *     one is set.
 */
import {
  findFirmInvoiceSettings,
  missingInvoiceSettings,
  isInvoicePlaceholder,
  EMPTY_FIRM_INVOICE_SETTINGS,
  type FirmInvoiceSettings,
} from '@/lib/billing/firm-defaults';
import { getServiceDbForFirm } from '@/lib/tenancy/service-db';
import { loadFirmIntegrations, usesPlatformEnv } from '@/lib/firm/integrations';
import {
  evaluateFeature,
  isPlatformConfigured,
  featureRequirements,
  FEATURE_KEYS,
  type FeatureKey,
  type FeatureReason,
} from '@/lib/firm/features';
import { sealSecretBag } from '@/lib/firm/secrets';
import { loadLiveInstallations } from '@/lib/apps/installations';
import { loadBlockedApps, loadRevocations } from '@/lib/apps/instance-policy';
import { RESUME_REFUSAL_TEXT, resumeRefusal, type ResumeRefusal } from '@/lib/apps/catalog-apply';
import { tellInstallers } from '@/lib/apps/manifest-refresh';
import { storedManifest } from '@/lib/apps/state';
import { featureBlocked, featureConsent } from '@/lib/apps/feature-consent';
import { appsOnFeature } from '@/lib/apps/install-unit';
import type { AppCategory } from '@/lib/apps/manifest';

// ── Invoice settings ─────────────────────────────────────────────────

export interface OperatorInvoiceSettings {
  /** False when the firm has no `firm_invoice_settings` row at all. */
  present: boolean;
  settings: FirmInvoiceSettings;
  /** `missingInvoiceSettings()` — blank or still-placeholder required fields. */
  missing: string[];
  /** Which fields are still carrying the provisioning placeholder, by key. */
  placeholderFields: string[];
}

export async function readInvoiceSettings(firmId: string): Promise<OperatorInvoiceSettings> {
  const found = await findFirmInvoiceSettings(firmId);
  const settings = found ?? EMPTY_FIRM_INVOICE_SETTINGS;
  return {
    present: found !== null,
    settings,
    missing: found ? missingInvoiceSettings(found) : [],
    placeholderFields: (Object.keys(settings) as (keyof FirmInvoiceSettings)[]).filter((k) =>
      isInvoicePlaceholder(settings[k] ?? ''),
    ),
  };
}

export async function saveInvoiceSettings(
  firmId: string,
  values: FirmInvoiceSettings,
  updatedBy: string,
): Promise<OperatorInvoiceSettings> {
  const { error } = await getServiceDbForFirm(firmId)
    .from('firm_invoice_settings')
    .upsert(
      {
        firm_address: values.firmAddress,
        firm_address2: values.firmAddress2,
        firm_tin: values.firmTIN,
        bank_name: values.bankName,
        bank_account_no: values.bankAccountNo,
        bank_account_name: values.bankAccountName,
        signer_name: values.signerName,
        invoice_prefix: values.invoicePrefix,
        updated_by: updatedBy,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'firm_id' },
    );
  if (error) throw new Error(`firm_invoice_settings write failed: ${error.message}`);
  return readInvoiceSettings(firmId);
}

// ── Features and credentials ─────────────────────────────────────────

export interface OperatorFeatureRow {
  key: FeatureKey;
  /** The Apps page's category of the key's apps, so the list groups as the firm sees it. */
  category: AppCategory;
  /** Level 1: `firms.settings.features[key] === true`. */
  entitled: boolean;
  /** Level 2: a `firm_integrations` row exists… */
  registered: boolean;
  /** …and its switch is on: the firm's install, never the operator's to write. */
  enabled: boolean;
  /** Who installed the key's apps and when, read-only. Null when nothing is installed. */
  installation: OperatorInstallation | null;
  /** The non-secret half of the row. */
  config: Record<string, unknown>;
  /** True when the firm declared the platform app to be its own. */
  usesPlatformEnv: boolean;
  byo: boolean;
  configFields: readonly string[];
  secretFields: readonly string[];
  /**
   * Which named secrets currently hold a non-empty value. Names only — a
   * stored secret never leaves the server, so the operator sees "set" or "not
   * set" and can replace or clear, never read.
   */
  secretsSet: string[];
  /** The guard's own answer, from `evaluateFeature` — not a re-derivation. */
  available: boolean;
  reason: FeatureReason;
}

export interface OperatorInstallation {
  apps: string[];
  origin: 'consent' | 'provisioned' | 'migrated';
  installedByName: string | null;
  installedAt: string;
}

/**
 * Every feature for one firm, with the resolved state and the reason it is off.
 *
 * The toggle alone is a lie: a feature can be switched on and still unusable
 * because the firm was never entitled to it, or because the platform env it
 * needs is absent, or because its own credentials are half-filled. So the row
 * carries all three levels and the guard's own verdict over them.
 *
 * The verdict comes from `evaluateFeature` — the pure core `resolveFeature`
 * itself runs — fed the integration row already loaded above and the
 * entitlement already passed in, the same way `resolveFeatureFlags` does it.
 * Calling `resolveFeature` per key instead would re-read the firm config and
 * the integration row eleven times over, and React's `cache` does not dedupe
 * them here: request memoization does not extend to Route Handlers, so in
 * /api/platform/firms/[id]/features — which calls this twice per PATCH —
 * nothing collapses those reads. It also keeps `entitled` and `available`
 * derived from one source rather than two reads that can disagree.
 */
export async function readFeatureRows(
  firmId: string,
  entitlements: Record<string, boolean>,
): Promise<OperatorFeatureRow[]> {
  const [integrations, installations, blockedApps] = await Promise.all([
    loadFirmIntegrations(firmId),
    loadLiveInstallations(firmId),
    loadBlockedApps(),
  ]);
  const installers = await personNames(
    firmId,
    [...installations.values()].map((i) => i.installedBy).filter((id): id is string => !!id),
  );

  return FEATURE_KEYS.map((key) => {
      const integration = integrations.get(key) ?? null;
      const requirements = featureRequirements(key);
      const state = evaluateFeature(key, {
        entitled: entitlements[key] === true,
        integration,
        platformConfigured: isPlatformConfigured(key),
        blocked: featureBlocked(key, blockedApps),
        consent: featureConsent(key, installations),
      });
      const installed = appsOnFeature(key)
        .map((app) => installations.get(app.id))
        .filter((i): i is NonNullable<typeof i> => !!i);

      return {
        key,
        category: appsOnFeature(key)[0]?.category ?? 'integrations',
        entitled: entitlements[key] === true,
        registered: integration !== null,
        enabled: integration?.enabled === true,
        installation: installed.length === 0
          ? null
          : {
              apps: installed.map((i) => i.appId),
              origin: installed[0].origin,
              installedByName: installed[0].installedBy ? installers.get(installed[0].installedBy) ?? null : null,
              installedAt: installed[0].installedAt,
            },
        config: integration?.config ?? {},
        usesPlatformEnv: usesPlatformEnv(integration),
        byo: requirements.byo,
        configFields: requirements.config,
        secretFields: requirements.secrets,
        secretsSet: Object.entries(integration?.credentials ?? {})
          .filter(([, value]) => value.trim() !== '')
          .map(([name]) => name),
        available: state.available,
        reason: state.reason,
      };
  });
}

async function personNames(firmId: string, personIds: string[]): Promise<Map<string, string>> {
  if (personIds.length === 0) return new Map();
  const { data, error } = await getServiceDbForFirm(firmId)
    .from('team')
    .select('person_id, name')
    .in('person_id', [...new Set(personIds)]);
  if (error) throw new Error(`team read failed: ${error.message}`);
  return new Map(((data ?? []) as { person_id: string; name: string }[]).map((r) => [r.person_id, r.name]));
}

/**
 * The plain-English reason a feature is off, in the operator's terms.
 * Pure, so it is testable and so the wording lives in one place.
 */
export function featureReasonText(reason: FeatureReason): string {
  switch (reason) {
    case 'ok':
      return 'Available';
    case 'not_entitled':
      return 'Not entitled — the firm is not signed up for this feature';
    case 'not_registered':
      return 'No firm_integrations row — an unregistered feature is off, never unrestricted';
    case 'blocked_on_instance':
      return 'Blocked on this instance (Apps → block list)';
    case 'switched_off':
      return 'Registered, not installed — a partner installs it from the firm’s Apps page';
    case 'needs_reconsent':
      return 'Installed, but what it sends out changed — a partner has to approve it again';
    case 'platform_unconfigured':
      return 'The platform environment this feature depends on is not configured';
    case 'credentials_missing':
      return 'The firm’s own credentials or config for this integration are incomplete';
    case 'allowance_spent':
      return 'The firm’s AI allowance for this hour or day is spent';
  }
}

async function ensureIntegrationRow(firmId: string, key: FeatureKey): Promise<void> {
  const db = getServiceDbForFirm(firmId);
  const { data, error } = await db
    .from('firm_integrations')
    .select('feature')
    .eq('feature', key)
    .maybeSingle();
  if (error) throw new Error(`firm_integrations read failed: ${error.message}`);
  if (data) return;

  // Written disabled, exactly as provisioning writes it: registering an
  // integration is not the same act as switching it on.
  const { error: insertErr } = await db
    .from('firm_integrations')
    .insert({ feature: key, enabled: false, config: {} });
  if (insertErr) throw new Error(`firm_integrations insert failed: ${insertErr.message}`);
}

/**
 * The non-secret half of a bring-your-own integration: directory id,
 * application id, SharePoint site, OneDrive user, and the `usePlatformEnv`
 * declaration. Merged over what is there so a partial save doesn't blank a
 * field the form didn't render.
 */
export async function setIntegrationConfig(
  firmId: string,
  key: FeatureKey,
  patch: Record<string, unknown>,
): Promise<void> {
  await ensureIntegrationRow(firmId, key);
  const db = getServiceDbForFirm(firmId);

  const { data, error } = await db
    .from('firm_integrations')
    .select('config')
    .eq('feature', key)
    .maybeSingle();
  if (error) throw new Error(`firm_integrations read failed: ${error.message}`);

  const merged = { ...((data?.config ?? {}) as Record<string, unknown>), ...patch };
  const { error: writeErr } = await db
    .from('firm_integrations')
    .update({ config: merged })
    .eq('feature', key);
  if (writeErr) throw new Error(`firm_integrations update failed: ${writeErr.message}`);
}

/**
 * Store or replace named secrets, sealed.
 *
 * The bag is read, merged and re-sealed so setting one secret does not
 * silently drop another stored beside it, and an empty value
 * removes that name rather than storing an empty string (which `evaluateFeature`
 * would read as missing anyway, but as a value that looks set in this UI).
 *
 * Nothing here returns a plaintext value, and no caller may ask for one:
 * `readFeatureRows` reports names, never values.
 */
export async function setIntegrationSecrets(
  firmId: string,
  key: FeatureKey,
  values: Record<string, string>,
): Promise<void> {
  await ensureIntegrationRow(firmId, key);
  const integrations = await loadFirmIntegrations(firmId);
  const current = integrations.get(key)?.credentials ?? {};

  const merged: Record<string, string> = { ...current };
  for (const [name, value] of Object.entries(values)) {
    if (value.trim() === '') delete merged[name];
    else merged[name] = value;
  }

  const sealed = Object.keys(merged).length > 0 ? sealSecretBag(merged) : null;
  const { error } = await getServiceDbForFirm(firmId)
    .from('firm_integrations')
    .update({ credentials_enc: sealed })
    .eq('feature', key);
  if (error) throw new Error(`firm_integrations update failed: ${error.message}`);
}

/** Drop every stored secret for one integration. */
export async function clearIntegrationSecrets(firmId: string, key: FeatureKey): Promise<void> {
  const { error } = await getServiceDbForFirm(firmId)
    .from('firm_integrations')
    .update({ credentials_enc: null })
    .eq('feature', key);
  if (error) throw new Error(`firm_integrations update failed: ${error.message}`);
}

// ── Installed apps ───────────────────────────────────────────────────

export interface OperatorInstalledApp {
  appId: string;
  status: string;
  origin: 'consent' | 'provisioned' | 'migrated';
  installedByName: string | null;
  installedAt: string;
}

/** A firm's live installations, read-only: the install is the firm's, never the operator's. */
export async function readFirmInstallations(firmId: string): Promise<OperatorInstalledApp[]> {
  const installations = [...(await loadLiveInstallations(firmId)).values()];
  const names = await personNames(
    firmId,
    installations.map((i) => i.installedBy).filter((id): id is string => !!id),
  );
  return installations
    .map((i) => ({
      appId: i.appId,
      status: i.status,
      origin: i.origin,
      installedByName: i.installedBy ? names.get(i.installedBy) ?? null : null,
      installedAt: i.installedAt,
    }))
    .sort((a, b) => a.appId.localeCompare(b.appId));
}

// ── Suspended apps, and resuming one ─────────────────────────────────

export interface OperatorSuspendedApp {
  installationId: string;
  appId: string;
  name: string;
  version: string;
  reason: string | null;
  /** When the row last changed: the suspension, for a suspended row. */
  since: string;
  /** Why Resume is refused now, or null when it would run. */
  refusal: ResumeRefusal | null;
  refusalText: string | null;
}

interface SuspendedRow {
  id: string;
  app_id: string;
  kind: string;
  status: string;
  app_version: string;
  manifest: unknown;
  suspended_reason: string | null;
  updated_at: string;
}

const SUSPENDED_COLUMNS = 'id, app_id, kind, status, app_version, manifest, suspended_reason, updated_at';

/** The firm's suspended installations, each with whether an operator could resume it now. */
export async function readSuspendedInstallations(firmId: string): Promise<OperatorSuspendedApp[]> {
  const [{ data, error }, blocked, revocations] = await Promise.all([
    getServiceDbForFirm(firmId).from('app_installations').select(SUSPENDED_COLUMNS).eq('status', 'suspended'),
    loadBlockedApps(),
    loadRevocations(),
  ]);
  if (error) throw new Error(`app_installations read failed: ${error.message}`);
  return ((data ?? []) as SuspendedRow[])
    .map((row) => {
      const refusal = resumeRefusal(row, blocked.has(row.app_id), revocations.get(row.app_id)?.versions ?? null);
      return {
        installationId: row.id,
        appId: row.app_id,
        name: storedManifest(row.manifest)?.name ?? row.app_id,
        version: row.app_version,
        reason: row.suspended_reason,
        since: row.updated_at,
        refusal,
        refusalText: refusal ? RESUME_REFUSAL_TEXT[refusal] : null,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

export type ResumeOutcome =
  | { ok: true; appId: string; name: string; version: string; reason: string | null }
  | { ok: false; reason: ResumeRefusal | 'not_found' };

/**
 * Let a suspended connected app run again, when nothing that suspended it
 * still stands. The grant is untouched — the pinned manifest, the scopes and
 * the disclosures are what a partner approved — so this widens nothing. The
 * row is written on the condition that it is still suspended, so a partner
 * removing the app at the same moment wins. The consent trail records the
 * operator; the caller writes the audit row.
 */
export async function resumeInstallation(
  firmId: string,
  installationId: string,
  operator: { authUserId: string; email: string; name: string | null },
): Promise<ResumeOutcome> {
  const db = getServiceDbForFirm(firmId);
  const [{ data, error }, blocked, revocations] = await Promise.all([
    db.from('app_installations').select(SUSPENDED_COLUMNS).eq('id', installationId).maybeSingle(),
    loadBlockedApps(),
    loadRevocations(),
  ]);
  if (error) throw new Error(`app_installations read failed: ${error.message}`);
  const row = data as SuspendedRow | null;
  if (!row) return { ok: false, reason: 'not_found' };

  const refusal = resumeRefusal(row, blocked.has(row.app_id), revocations.get(row.app_id)?.versions ?? null);
  if (refusal) return { ok: false, reason: refusal };

  const { data: resumed, error: writeError } = await db
    .from('app_installations')
    .update({ status: 'active', suspended_reason: null })
    .eq('id', row.id)
    .eq('status', 'suspended')
    .select('id');
  if (writeError) throw new Error(`app_installations resume failed: ${writeError.message}`);
  if ((resumed ?? []).length !== 1) return { ok: false, reason: 'not_suspended' };

  const name = storedManifest(row.manifest)?.name ?? row.app_id;
  const { error: consentError } = await db.from('app_consents').insert({
    app_id: row.app_id, installation_id: row.id, action: 'unsuspend', actor_type: 'operator',
    actor_id: operator.authUserId, actor_name: operator.name ?? operator.email, consent_hash: '', consent: {},
  });
  if (consentError) console.error('[platform] resume consent row failed:', consentError.message);

  await tellInstallers(firmId, row.app_id, `${name} was resumed`,
    `The instance's operator resumed ${name} (version ${row.app_version}). It runs again with what your firm approved; nothing it may see or do changed. Remove it from Apps if you no longer want it.`);

  return { ok: true, appId: row.app_id, name, version: row.app_version, reason: row.suspended_reason };
}
