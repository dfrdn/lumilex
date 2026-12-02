import { NextResponse } from 'next/server';
import { getSession } from '@/lib/session';
import { loadCatalogFirmView } from '@/lib/apps/catalog-firm';

/**
 * GET /api/apps/catalog — what this firm may install from the catalogs its
 * Lumilex trusts (docs/rfcs/0001-implementation-spec.md, J4): the current,
 * verified listings less what the firm already has and what the operator
 * blocked, each with its review. Read-only; nothing here is fetched from a
 * publisher.
 */
export async function GET() {
  const session = await getSession();
  if (!session?.user?.notionUserId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const view = await loadCatalogFirmView(session.firmId);
  return NextResponse.json(view, { headers: { 'Cache-Control': 'no-store' } });
}
