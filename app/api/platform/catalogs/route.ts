import { NextResponse, type NextRequest } from 'next/server';
import { requireOperator } from '@/lib/platform/auth';
import { CatalogConflict, addCatalog, allFirmIds, removeCatalog } from '@/lib/platform/firms';
import { listCatalogs } from '@/lib/apps/catalog-store';
import { parseCatalogKey } from '@/lib/apps/catalog-verify';
import { refreshCatalogs, syncRevocations } from '@/lib/apps/catalog-refresh';
import { manifestHost } from '@/lib/apps/connected-manifest';
import { validateBody, platformCatalogCreateSchema, platformCatalogDeleteSchema } from '@/lib/validation';
import { logOperatorAuditAcrossFirms, getClientIP } from '@/lib/audit';

/**
 * The catalogs this instance trusts (docs/rfcs/0001-implementation-spec.md, J4).
 *
 * POST adds one: an https address on a host name and one to five pinned
 * Ed25519 keys, each of which must parse as a public key. It is fetched at
 * once, and the answer says whether it verified. DELETE removes one: its
 * listings disappear from every firm's catalog and its revocations stop
 * applying, and installs it listed keep running.
 *
 * Trusting a catalog changes what every firm may install, so each change is
 * audited into every firm's log.
 */

export async function POST(req: NextRequest) {
  const guard = await requireOperator();
  if (!guard.ok) return guard.response;

  const validation = await validateBody(req, platformCatalogCreateSchema);
  if (!validation.success) return validation.response;
  const body = validation.data;
  if (!manifestHost(body.url)) {
    return NextResponse.json({ error: 'invalid_url', message: 'An https:// address on a host name, on the standard port.' }, { status: 400 });
  }
  const bad = body.publicKeys.find((k) => !parseCatalogKey(k.ed25519_spki_b64));
  if (bad) {
    return NextResponse.json({ error: 'invalid_key', message: `Key ${bad.kid} is not an Ed25519 public key (SubjectPublicKeyInfo, base64).` }, { status: 400 });
  }

  let id: string;
  try {
    ({ id } = await addCatalog({ name: body.name, url: body.url, publicKeys: body.publicKeys }, guard.operator.authUserId));
  } catch (err) {
    if (err instanceof CatalogConflict) return NextResponse.json({ error: 'conflict', message: err.message }, { status: 409 });
    throw err;
  }
  logOperatorAuditAcrossFirms(await allFirmIds(), {
    entityType: 'Catalog', entityId: id, entityName: body.name, action: 'trusted',
    newValue: JSON.stringify({ url: body.url, kids: body.publicKeys.map((k) => k.kid) }),
    operator: guard.operator, ipAddress: getClientIP(req),
  });
  const refreshed = await refreshCatalogs({ only: id });
  return NextResponse.json({ id, refresh: refreshed.catalogs[0] ?? null, catalogs: await listCatalogs() }, { status: 201 });
}

export async function DELETE(req: NextRequest) {
  const guard = await requireOperator();
  if (!guard.ok) return guard.response;

  const validation = await validateBody(req, platformCatalogDeleteSchema);
  if (!validation.success) return validation.response;
  const existing = (await listCatalogs()).find((c) => c.id === validation.data.id);
  if (!existing || !(await removeCatalog(existing.id))) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  logOperatorAuditAcrossFirms(await allFirmIds(), {
    entityType: 'Catalog', entityId: existing.id, entityName: existing.name, action: 'untrusted',
    newValue: existing.url, operator: guard.operator, ipAddress: getClientIP(req),
  });
  const revokedApps = await syncRevocations();
  return NextResponse.json({ catalogs: await listCatalogs(), revokedApps });
}
