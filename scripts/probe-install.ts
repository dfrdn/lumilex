import type { SupabaseClient } from '@supabase/supabase-js';
import { PRACTICE_AREA_KEYS, type FeatureKey } from '../lib/firm/feature-shape';
import { appsOnFeature } from '../lib/apps/install-unit';
import { consentDocument, grantOnConsent } from '../lib/apps/consent';

/**
 * Switch a feature on for a fixture firm the one way the code allows: through
 * apply_app_change, which writes `firm_integrations.enabled` together with the
 * installation and its consent row. A probe that set `enabled` directly would
 * leave a switch with no installation behind it, which `resolveFeature` reads
 * as `needs_reconsent` (off) and rls-probe's consistency check fails on.
 *
 * The actor is the system, not a person: nobody consented, a probe did. The
 * firm_integrations row must already exist (registration stays separate).
 */
export async function installForProbe(
  db: SupabaseClient,
  firmId: string,
  feature: FeatureKey,
  actorName = 'probe',
): Promise<string> {
  const unit = appsOnFeature(feature);
  if (unit.length === 0) throw new Error(`installForProbe: no app on ${feature}`);
  const disclosures = consentDocument(unit).disclosures;
  const { data, error } = await db.rpc('apply_app_change', {
    p_firm_id: firmId,
    p_effect: 'install',
    p_app_ids: unit.map((a) => a.id),
    p_feature: feature,
    p_expected: { installation: 'none' },
    p_install: { kind: 'builtin', origin: 'provisioned', granted_disclosures: grantOnConsent(disclosures, null) },
    p_consent: { action: 'provisioned', actor_type: 'system', actor_name: actorName },
    p_request_id: null,
  });
  if (error) throw new Error(`installForProbe(${feature}) failed: ${error.message}`);
  return data as string;
}

/**
 * Give a fixture firm the practice areas a real firm is provisioned with:
 * entitled, registered and installed, each through apply_app_change. Like
 * provisioning, it grants only what installing grants, so the client-report
 * email (a call-gated disclosure) stays off until a partner grants it.
 */
export async function installPracticeAreasForProbe(
  db: SupabaseClient,
  firmId: string,
  actorName = 'probe',
): Promise<void> {
  const { data: firm, error: readErr } = await db.from('firms').select('settings').eq('id', firmId).single();
  if (readErr) throw new Error(`installPracticeAreasForProbe: firms read failed: ${readErr.message}`);
  const settings = (firm?.settings ?? {}) as { features?: Record<string, boolean> };
  const features = { ...Object.fromEntries(PRACTICE_AREA_KEYS.map((k) => [k, true])), ...(settings.features ?? {}) };
  const { error: updErr } = await db.from('firms').update({ settings: { ...settings, features } }).eq('id', firmId);
  if (updErr) throw new Error(`installPracticeAreasForProbe: entitlement failed: ${updErr.message}`);
  const { error: regErr } = await db.from('firm_integrations').upsert(
    PRACTICE_AREA_KEYS.map((feature) => ({ firm_id: firmId, feature, enabled: false, config: {} })),
    { onConflict: 'firm_id,feature', ignoreDuplicates: true },
  );
  if (regErr) throw new Error(`installPracticeAreasForProbe: registration failed: ${regErr.message}`);
  for (const key of PRACTICE_AREA_KEYS) await installForProbe(db, firmId, key, actorName);
}
