import { NextResponse, type NextRequest } from 'next/server';
import { getSession } from '@/lib/session';
import { validateBody, appContextSchema } from '@/lib/validation';
import { getClientIP, logAudit } from '@/lib/audit';
import { checkRateLimit } from '@/lib/rate-limit';
import { consumeSharedLimit, rateLimitHeaders } from '@/lib/rate-limit-shared';
import { getSupabaseServerAuthClient } from '@/lib/supabase-server';
import { loadConnectedInstallations } from '@/lib/apps/extensions';
import { extensionsAt, type PanelLocation } from '@/lib/apps/panels';
import { isAppInstalled } from '@/lib/apps/gate';
import { mintContextToken, recordTypeOf, type ContextRecord } from '@/lib/apps/context-token';
import { isAppSigningConfigured } from '@/lib/apps/signing-key';

/**
 * POST /api/apps/installations/[id]/context — a signed context for the record
 * a panel or action of an installed outside app sits beside
 * (docs/rfcs/0001-implementation-spec.md, H4).
 *
 * The installation must be active, the placement in its approved manifest at
 * that location (within what the firm still grants), and the record readable
 * through the viewer's own client: a record they cannot open is 404, and no
 * context is made for it. Invoking an action is audited; opening a panel is
 * not, because a panel opens on every visit to the page.
 *
 * Two limits: 120 a minute per person, counted in this process as a cheap
 * first gate, and 1,200 a minute per installation, counted in the firm's
 * ledger (lib/rate-limit-shared.ts) so it holds across every server instance.
 * The second is spent only once the installation is known to be the firm's.
 */

const PER_PERSON = { limit: 120, windowSeconds: 60 };
const PER_INSTALLATION = { limit: 1200, windowSeconds: 60 };

const SUBJECT_AREA: Partial<Record<PanelLocation, string>> = {
  'subject:corporation': 'corporate-secretary',
  'subject:trademark': 'trademarks',
  'subject:case': 'cases',
};

const RECORD_TABLE: Record<PanelLocation, { table: string; key: string; columns: string }> = {
  matter: { table: 'matters', key: 'notion_id', columns: 'notion_id' },
  client: { table: 'clients', key: 'notion_id', columns: 'notion_id' },
  deliverable: { table: 'deliverables', key: 'notion_id', columns: 'notion_id, matter_id' },
  'subject:corporation': { table: 'corporations', key: 'id', columns: 'id' },
  'subject:trademark': { table: 'trademarks', key: 'id', columns: 'id' },
  'subject:case': { table: 'cases', key: 'id', columns: 'id' },
};

const notFound = () => NextResponse.json({ error: 'Not found' }, { status: 404 });

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session?.user?.notionUserId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const validation = await validateBody(req, appContextSchema);
  if (!validation.success) return validation.response;
  const { location, recordId, purpose, placementId } = validation.data;

  const byPerson = checkRateLimit(`app-context:person:${session.user.notionUserId}`, PER_PERSON);
  if (!byPerson.allowed) {
    return NextResponse.json(
      { error: 'Too many requests' },
      { status: 429, headers: rateLimitHeaders(byPerson, PER_PERSON.limit, Date.now()) },
    );
  }
  if (!isAppSigningConfigured()) return notFound();

  const { id } = await params;
  const installation = (await loadConnectedInstallations(session.firmId)).find((i) => i.id === id);
  if (!installation) return notFound();
  const spent = await consumeSharedLimit(session.firmId, `app-context:${installation.id}`, PER_INSTALLATION);
  if (!spent.allowed) {
    return NextResponse.json(
      { error: 'Too many requests' },
      { status: 429, headers: rateLimitHeaders(spent, PER_INSTALLATION.limit, Date.now()) },
    );
  }
  const here = extensionsAt(installation.manifest, location, installation);
  const placement = purpose === 'panel'
    ? here.panels.find((p) => p.id === placementId)
    : here.actions.find((a) => a.id === placementId);
  if (!placement) return notFound();

  const area = SUBJECT_AREA[location];
  if (area && !(await isAppInstalled(session.firmId, area))) return notFound();

  const t = RECORD_TABLE[location];
  const authed = await getSupabaseServerAuthClient();
  const { data: row, error } = await authed.from(t.table).select(t.columns).eq(t.key, recordId).maybeSingle();
  if (error && error.code !== '22P02') {
    console.error(`[apps/context] ${t.table} read failed:`, error.message);
    return NextResponse.json({ error: 'Could not read the record' }, { status: 500 });
  }
  if (!row) return notFound();

  const matterId = (row as unknown as Record<string, unknown>).matter_id;
  const record: ContextRecord = {
    ...recordTypeOf(location),
    id: recordId,
    ...(typeof matterId === 'string' && matterId ? { matter_id: matterId } : {}),
  };
  const minted = mintContextToken({
    firmId: session.firmId,
    installation: { id: installation.id, appId: installation.appId },
    viewerPersonId: session.user.notionUserId,
    record,
    purpose,
  });

  if (purpose === 'action') {
    logAudit({
      firmId: session.firmId,
      entityType: 'AppAction',
      entityId: installation.appId,
      entityName: installation.manifest.name,
      action: 'invoked',
      newValue: JSON.stringify({ action: placementId, location, record: recordId }),
      performedBy: session.user.notionUserId,
      performedByName: session.user.name,
      ipAddress: getClientIP(req),
    });
  }

  return NextResponse.json(
    { token: minted.token, expiresAt: new Date(minted.exp * 1000).toISOString(), ...(purpose === 'action' ? { url: placement.url } : {}) },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
