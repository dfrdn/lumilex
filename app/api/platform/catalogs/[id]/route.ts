import { NextResponse, type NextRequest } from 'next/server';
import { requireOperator } from '@/lib/platform/auth';
import { allFirmIds, setCatalogEnabled, setCatalogKeys } from '@/lib/platform/firms';
import { listCatalogs } from '@/lib/apps/catalog-store';
import { parseCatalogKey } from '@/lib/apps/catalog-verify';
import { refreshCatalogs, syncRevocations } from '@/lib/apps/catalog-refresh';
import { validateBody, platformCatalogPatchSchema } from '@/lib/validation';
import { logOperatorAuditAcrossFirms, getClientIP } from '@/lib/audit';

/**
 * PATCH /api/platform/catalogs/[id] — switch a trusted catalog off or on,
 * replace the keys it may be signed with, or fetch it now. Off, its listings
 * leave every firm's catalog and its revocations stop applying; the keys and
 * the last good copy stay, so on again is immediate. New keys (one to five,
 * each an Ed25519 public key) are how a rotation is followed: the maintainers'
 * new kid is pinned before they sign with it and the old one dropped after,
 * with the sequence, the cached copy and installs' provenance untouched.
 * Every change is audited into every firm's log.
 */
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requireOperator();
  if (!guard.ok) return guard.response;

  const { id } = await params;
  const validation = await validateBody(req, platformCatalogPatchSchema);
  if (!validation.success) return validation.response;
  const body = validation.data;
  const bad = body.publicKeys?.find((k) => !parseCatalogKey(k.ed25519_spki_b64));
  if (bad) {
    return NextResponse.json({ error: 'invalid_key', message: `Key ${bad.kid} is not an Ed25519 public key (SubjectPublicKeyInfo, base64).` }, { status: 400 });
  }
  const existing = (await listCatalogs()).find((c) => c.id === id);
  if (!existing) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const ip = getClientIP(req);

  if (body.publicKeys) {
    const changed = await setCatalogKeys(id, body.publicKeys);
    if (!changed) return NextResponse.json({ error: 'Not found' }, { status: 404 });
    const after = body.publicKeys.map((k) => k.kid);
    logOperatorAuditAcrossFirms(await allFirmIds(), {
      entityType: 'Catalog', entityId: id, entityName: existing.name, action: 'keys_changed',
      oldValue: JSON.stringify({ kids: changed.kids }),
      newValue: JSON.stringify({
        url: existing.url, kids: after,
        added: after.filter((k) => !changed.kids.includes(k)), removed: changed.kids.filter((k) => !after.includes(k)),
      }),
      operator: guard.operator, ipAddress: ip,
    });
  }
  if (body.enabled !== undefined && body.enabled !== existing.enabled) {
    if (!(await setCatalogEnabled(id, body.enabled))) return NextResponse.json({ error: 'Not found' }, { status: 404 });
    logOperatorAuditAcrossFirms(await allFirmIds(), {
      entityType: 'Catalog', entityId: id, entityName: existing.name, action: body.enabled ? 'enabled' : 'disabled',
      newValue: existing.url, operator: guard.operator, ipAddress: ip,
    });
    await syncRevocations();
  }
  const refreshed = body.refresh ? (await refreshCatalogs({ only: id })).catalogs[0] ?? null : null;
  return NextResponse.json({ refresh: refreshed, catalogs: await listCatalogs() });
}
