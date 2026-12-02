import { NextResponse, type NextRequest } from 'next/server';
import { getSession } from '@/lib/session';
import { validateBody, apiKeyCreateSchema } from '@/lib/validation';
import { refuseInDemo } from '@/lib/demo/guard';
import { getClientIP, logAudit } from '@/lib/audit';
import { decideKeyChange } from '@/lib/api/keys-rule';
import { createKey, expireKeySoon, isRequestOfFirm, listKeys, loadKeyInstallation, revokeKey } from '@/lib/api/keys';
import { activePartnerCount } from '@/lib/apps/partners';
import { isScope, scopeCovers } from '@/lib/apps/scopes';

async function target(firmId: string, id: string) {
  const installation = await loadKeyInstallation(firmId, id);
  if (installation) return { installation };
  // A request id names an app that is asked for, not installed: say so rather than "no such thing".
  const asked = await isRequestOfFirm(firmId, id);
  return {
    response: asked
      ? NextResponse.json({ error: 'not_installed', message: 'This app isn’t installed yet, so it has no keys.' }, { status: 403 })
      : NextResponse.json({ error: 'Not found' }, { status: 404 }),
  };
}

/** The installation's keys, by their first characters. The keys themselves are never shown again. */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session?.user?.notionUserId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const { id } = await params;
  const t = await target(session.firmId, id);
  if (!t.installation) return t.response;

  const decision = decideKeyChange({
    action: 'list',
    actor: { role: session.user.role, active: true },
    firm: { activePartners: await activePartnerCount(session.firmId) },
    installation: t.installation,
  });
  if (!decision.ok) return NextResponse.json({ error: decision.reason, message: decision.message }, { status: 403 });

  return NextResponse.json({ keys: await listKeys(session.firmId, t.installation.id) }, { headers: { 'Cache-Control': 'no-store' } });
}

/** Make a key. It is in this response once and stored only as its hash. */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session?.user?.notionUserId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  // A key is a way in from outside; the demo hands none out.
  const refused = await refuseInDemo(session.firmId, 'API keys');
  if (refused) return refused;

  const validation = await validateBody(req, apiKeyCreateSchema);
  if (!validation.success) return validation.response;
  const body = validation.data;

  const { id } = await params;
  const t = await target(session.firmId, id);
  if (!t.installation) return t.response;
  const installation = t.installation;

  const decision = decideKeyChange({
    action: 'create',
    actor: { role: session.user.role, active: true },
    firm: { activePartners: await activePartnerCount(session.firmId) },
    installation,
  });
  if (!decision.ok) return NextResponse.json({ error: decision.reason, message: decision.message }, { status: 403 });
  if (!installation.serviceAccountId) {
    return NextResponse.json({ error: 'not_ready', message: 'This app has no account to act as yet.' }, { status: 409 });
  }

  const scopes = body.scopes ? [...new Set(body.scopes)].sort() : installation.grantedScopes;
  const beyond = scopes.filter((s) => !isScope(s) || !scopeCovers(installation.grantedScopes, s));
  if (beyond.length > 0) {
    return NextResponse.json(
      {
        error: 'Validation failed',
        details: beyond.map((s) => (isScope(s) ? `${s}: the firm has not granted this app ${s}` : `${s}: not a scope`)),
      },
      { status: 400 },
    );
  }

  const created = await createKey({
    firmId: session.firmId,
    installationId: installation.id,
    principalId: installation.serviceAccountId,
    name: body.name,
    scopes,
    expiresInDays: body.expiresInDays,
    createdBy: session.user.notionUserId,
  });

  let replaced = null;
  if (body.replaces) {
    replaced = body.overlap
      ? await expireKeySoon(session.firmId, installation.id, body.replaces)
      : await revokeKey(session.firmId, installation.id, body.replaces, session.user.notionUserId);
  }

  logAudit({
    firmId: session.firmId,
    entityType: 'ApiKey',
    entityId: created.key.id,
    entityName: body.name,
    action: 'created',
    newValue: JSON.stringify({ app: installation.appId, prefix: created.key.prefix, scopes, expiresAt: created.key.expiresAt }),
    performedBy: session.user.notionUserId,
    performedByName: session.user.name,
    ipAddress: getClientIP(req),
  });
  if (replaced) {
    logAudit({
      firmId: session.firmId,
      entityType: 'ApiKey',
      entityId: replaced.id,
      entityName: replaced.name ?? undefined,
      action: body.overlap ? 'rotated' : 'revoked',
      newValue: JSON.stringify({ prefix: replaced.prefix, replacedBy: created.key.prefix }),
      performedBy: session.user.notionUserId,
      performedByName: session.user.name,
      ipAddress: getClientIP(req),
    });
  }

  return NextResponse.json(
    { key: created.key, secret: created.raw, replaced },
    { status: 201, headers: { 'Cache-Control': 'no-store' } },
  );
}
