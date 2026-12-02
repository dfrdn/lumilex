import { NextResponse, type NextRequest } from 'next/server';
import { getSession } from '@/lib/session';
import { refuseInDemo } from '@/lib/demo/guard';
import { getClientIP, logAudit } from '@/lib/audit';
import { oauthAuthorizeFormSchema } from '@/lib/validation';
import { getServiceDbForFirm } from '@/lib/tenancy/service-db';
import { runAppChange, CONNECTED_DEMO_REFUSAL } from '@/lib/apps/route-change';
import { ensureDelegate, recordUserConsent } from '@/lib/apps/delegates';
import { delegateConsentDocument } from '@/lib/apps/connected-manifest';
import { consentHash as hashConsent } from '@/lib/apps/consent-hash';
import { planAuthorize } from '@/lib/oauth/authorize-flow';
import { codeRedirect, deniedRedirect } from '@/lib/oauth/authorize';
import { mintAuthCode, oauthIssuer } from '@/lib/oauth/tokens';

/**
 * POST /api/oauth/authorize — the authorize page's answer
 * (docs/rfcs/0001-implementation-spec.md, G3).
 *
 * A form post, so the browser follows the 303 to the app with its code. The
 * request is decided again from scratch (lib/oauth/authorize-flow.ts) and the
 * consent hash and manifest digest the page showed must still be the current
 * ones; an install goes through the install rule and apply_app_change like
 * every other. A post from another site is refused before anything is read.
 * Anything that is not a yes goes back to the page, which says why.
 */

function sameOrigin(req: NextRequest): boolean {
  if (req.headers.get('sec-fetch-site') === 'cross-site') return false;
  const origin = req.headers.get('origin');
  if (!origin) return true;
  try {
    return new URL(origin).host === (req.headers.get('host') ?? '');
  } catch {
    return false;
  }
}

const see = (url: string, req: NextRequest) => NextResponse.redirect(new URL(url, req.url), 303);

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session?.user?.notionUserId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  if (!sameOrigin(req)) return NextResponse.json({ error: 'cross_site' }, { status: 403 });
  const refused = await refuseInDemo(session.firmId, CONNECTED_DEMO_REFUSAL);
  if (refused) return refused;

  const parsed = oauthAuthorizeFormSchema.safeParse(Object.fromEntries((await req.formData().catch(() => new FormData())).entries()));
  if (!parsed.success) return NextResponse.json({ error: 'Validation failed' }, { status: 400 });
  const form = parsed.data;
  const query = new URLSearchParams(form.query);
  const back = (extra = '') => see(`/oauth/authorize?${query.toString()}${extra}`, req);

  const plan = await planAuthorize(session, Object.fromEntries(query.entries()));
  if (plan.view === 'error') {
    if (plan.error === 'manifest_url_installs_disabled') {
      return NextResponse.json({ error: plan.error, message: plan.message }, { status: 403 });
    }
    return back();
  }
  if (form.decision === 'deny') {
    // Every view past an error has held the redirect to the app's own manifest.
    return see(plan.view === 'refused' ? plan.deny : deniedRedirect(plan.params.redirectUri, { state: plan.params.state, iss: oauthIssuer() }), req);
  }
  if (plan.view === 'refused') return back();

  const firmId = session.firmId;
  const person = { personId: session.user.notionUserId, name: session.user.name, role: session.user.role };
  const ip = getClientIP(req);
  const code = (installationId: string, principalId: string) => mintAuthCode({
    firmId,
    installationId,
    principalId,
    scopes: plan.scopes,
    codeChallenge: plan.params.codeChallenge,
    redirectUri: plan.params.redirectUri,
    createdBy: person.personId,
  });
  const toApp = (raw: string) => see(codeRedirect(plan.params.redirectUri, { code: raw, state: plan.params.state, iss: oauthIssuer() }), req);

  if (plan.view === 'install' || plan.view === 'request') {
    if (form.agree !== 'on') return back();
    if (form.consent_hash !== plan.facts.consentHash || form.manifest_sha256 !== plan.manifestSha256) return back('&stale=1');
    const res = await runAppChange(req, session, { ok: true, facts: plan.facts, request: null }, plan.change, {
      consentHash: form.consent_hash,
      note: form.note?.trim() ?? '',
    });
    if (res.status !== 200) return back();
    if (plan.view === 'request') return see(`/oauth/authorize/result?status=requested&app=${encodeURIComponent(plan.manifest.name)}`, req);

    const { id: installationId } = (await res.json()) as { id: string };
    let principalId: string | null = null;
    if (plan.manifest.principal === 'delegate') {
      principalId = await ensureDelegate(firmId, installationId, person, plan.manifest.name);
      const document = delegateConsentDocument(plan.manifest, plan.host, plan.scopes);
      await recordUserConsent({
        firmId, appId: plan.manifest.id, installationId, action: 'user_grant', person,
        consentHash: hashConsent(document), consent: document, ip,
      });
      logAudit({
        firmId, entityType: 'UserGrant', entityId: principalId, entityName: plan.manifest.name, action: 'created',
        newValue: JSON.stringify({ app: plan.manifest.id, scopes: plan.scopes }), performedBy: person.personId, performedByName: person.name, ipAddress: ip,
      });
    } else {
      const { data } = await getServiceDbForFirm(firmId).from('app_installations').select('service_account_id').eq('id', installationId).maybeSingle();
      principalId = (data?.service_account_id as string | null) ?? null;
    }
    if (!principalId) return back();
    return toApp(await code(installationId, principalId));
  }

  const row = plan.facts.installations[0];
  if (!row) return back();

  if (plan.view === 'connect') {
    if (!row.serviceAccountId) return back();
    logAudit({
      firmId, entityType: 'App', entityId: plan.manifest.id, entityName: plan.manifest.name, action: 'connected',
      newValue: JSON.stringify({ scopes: plan.scopes }), performedBy: person.personId, performedByName: person.name, ipAddress: ip,
    });
    return toApp(await code(row.id, row.serviceAccountId));
  }

  // A person's own grant.
  if (plan.view !== 'delegate' || form.agree !== 'on') return back();
  if (form.consent_hash !== plan.consentHash) return back('&stale=1');
  const principalId = await ensureDelegate(firmId, row.id, person, plan.manifest.name);
  await recordUserConsent({
    firmId, appId: plan.manifest.id, installationId: row.id, action: 'user_grant', person,
    consentHash: plan.consentHash, consent: plan.document, ip,
  });
  logAudit({
    firmId, entityType: 'UserGrant', entityId: principalId, entityName: plan.manifest.name, action: 'created',
    newValue: JSON.stringify({ app: plan.manifest.id, scopes: plan.scopes }), performedBy: person.personId, performedByName: person.name, ipAddress: ip,
  });
  return toApp(await code(row.id, principalId));
}
