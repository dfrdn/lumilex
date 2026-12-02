import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { requireOperator } from '@/lib/platform/auth';
import { findFirmForOperator, setFirmEntitlement } from '@/lib/platform/firms';
import {
  readFeatureRows,
  setIntegrationConfig,
  setIntegrationSecrets,
  clearIntegrationSecrets,
} from '@/lib/platform/firm-detail';
import { FEATURE_KEYS } from '@/lib/firm/feature-shape';
import { validateBody } from '@/lib/validation';
import { logOperatorAudit, getClientIP } from '@/lib/audit';
import { countHolders } from '@/lib/apps/holders';
import { appsOnFeature } from '@/lib/apps/install-unit';

/**
 * One feature for one firm: the entitlement, the non-secret config and the
 * sealed credentials.
 *
 * The switch itself is not here. Whether a firm's app is on is the firm's
 * decision, made by a partner on the firm's own Apps page and written only by
 * apply_app_change (lib/apps/apply.ts); a body that names `enabled` is refused
 * with 422, so an operator or consultant cannot turn on an app — an AI one
 * especially — that nobody at the firm approved.
 *
 * The levels are edited separately because they *are* separate — a firm can
 * be entitled to SharePoint, have installed it, and still have it unavailable
 * because the client secret is missing. The response always
 * carries the recomputed `resolveFeature()` verdict for every key, so the UI
 * shows what actually happened rather than what the operator asked for.
 *
 * Credentials are write-only. They arrive here in plaintext over the same TLS
 * everything else uses, are sealed by `lib/firm/secrets.ts`, and no route ever
 * sends one back — `readFeatureRows` reports which names are set, never their
 * values.
 */
const bodySchema = z
  .object({
    key: z.enum(FEATURE_KEYS),
    /** Level 1 — `firms.settings.features[key]`. */
    entitled: z.boolean().optional(),
    /** Level 3a — the non-secret half. Merged over what is stored. */
    config: z.record(z.string(), z.union([z.string(), z.boolean()])).optional(),
    /** Level 3b — sealed. An empty string removes that name. */
    secrets: z.record(z.string(), z.string()).optional(),
    /** Drop every stored secret for this integration. */
    clearSecrets: z.boolean().optional(),
  })
  .refine(
    (v) =>
      v.entitled !== undefined ||
      v.config !== undefined ||
      v.secrets !== undefined ||
      v.clearSecrets === true,
    'Nothing to change',
  );

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requireOperator();
  if (!guard.ok) return guard.response;

  const { id } = await params;
  const firm = await findFirmForOperator(id);
  if (!firm) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  return NextResponse.json({ features: await readFeatureRows(firm.id, firm.features) });
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requireOperator();
  if (!guard.ok) return guard.response;
  const { operator } = guard;

  const { id } = await params;
  const firm = await findFirmForOperator(id);
  if (!firm) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const raw: unknown = await req.clone().json().catch(() => null);
  if (raw && typeof raw === 'object' && 'enabled' in raw) {
    return NextResponse.json(
      {
        error: 'enabled_is_the_firms',
        detail: 'Installing an app is the firm’s decision: a partner installs it from the firm’s Apps page.',
      },
      { status: 422 },
    );
  }

  const validation = await validateBody(req, bodySchema);
  if (!validation.success) return validation.response;
  const body = validation.data;

  const before = (await readFeatureRows(firm.id, firm.features)).find((f) => f.key === body.key)!;
  const changes: string[] = [];

  // Taking the entitlement away switches the area off as surely as an
  // uninstall does, so it is refused for the same reason: people whose every
  // page is inside it would sign in to nothing.
  if (body.entitled === false && before.entitled) {
    const holders = await countHolders(firm.id);
    const held = appsOnFeature(body.key).reduce((n, app) => n + (holders.get(app.id) ?? 0), 0);
    if (held > 0) {
      return NextResponse.json(
        {
          error: `${held} active staff member(s) hold a role inside this app. The firm changes their roles first.`,
          code: 'has_holders',
        },
        { status: 409 },
      );
    }
  }

  if (body.entitled !== undefined && body.entitled !== before.entitled) {
    await setFirmEntitlement(firm.id, body.key, body.entitled);
    changes.push(`entitled ${before.entitled} → ${body.entitled}`);
  }
  if (body.config) {
    await setIntegrationConfig(firm.id, body.key, body.config);
    changes.push(`config: ${Object.keys(body.config).join(', ')}`);
  }
  if (body.clearSecrets) {
    await clearIntegrationSecrets(firm.id, body.key);
    changes.push('credentials cleared');
  } else if (body.secrets) {
    const named = Object.entries(body.secrets);
    await setIntegrationSecrets(firm.id, body.key, body.secrets);
    // Names only, never values — an audit row is read by the tenant's admins.
    changes.push(
      `credentials set: ${named
        .map(([name, value]) => (value.trim() === '' ? `${name} (removed)` : name))
        .join(', ')}`,
    );
  }

  // The firm row may have changed (entitlement lives in its settings jsonb).
  const fresh = (await findFirmForOperator(firm.id))!;
  const features = await readFeatureRows(fresh.id, fresh.features);
  const after = features.find((f) => f.key === body.key)!;

  if (changes.length > 0) {
    logOperatorAudit({
      firmId: firm.id,
      entityType: 'FirmIntegration',
      entityId: body.key,
      entityName: firm.name,
      action: 'updated',
      fieldChanged: body.key,
      oldValue: `${before.available ? 'available' : before.reason}`,
      newValue: `${changes.join('; ')} → ${after.available ? 'available' : after.reason}`,
      operator,
      ipAddress: getClientIP(req),
    });
  }

  return NextResponse.json({ features });
}
