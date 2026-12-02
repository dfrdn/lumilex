import { NextResponse, type NextRequest } from 'next/server';
import { getSession } from '@/lib/session';
import { refuseInDemo } from '@/lib/demo/guard';
import { getClientIP, logAudit } from '@/lib/audit';
import { checkRateLimit } from '@/lib/rate-limit';
import { firmBaseUrl } from '@/lib/firm/config';
import { resolveFeature } from '@/lib/firm/features';
import { validateBody, catalogInstallSchema } from '@/lib/validation';
import { CONNECTED_DEMO_REFUSAL } from '@/lib/apps/route-change';
import { catalogInstallRedirect, isListingRevoked, type CatalogContentEntry } from '@/lib/apps/catalog';
import { findCatalogListing } from '@/lib/apps/catalog-firm';
import { loadRevocations } from '@/lib/apps/instance-policy';
import { loadLiveInstallations } from '@/lib/apps/installations';
import { fetchContentPack, installContentPack, planContentInstall } from '@/lib/apps/catalog-install';
import { refusalStatus } from '@/lib/apps/install-rule';
import type { CatalogListing } from '@/lib/apps/catalog-store';

/**
 * POST /api/apps/catalog/[appId]/install — install something a trusted
 * catalog lists (docs/rfcs/0001-implementation-spec.md, J4).
 *
 * A connected app: the answer is where to send the person — the app's own
 * install page, told which Lumilex to come back to. The app then starts
 * authorization here, and the authorize page decides as for any connected
 * app, with the manifest held to the digest this catalog lists. Refused on the
 * demo, which installs nothing from outside.
 *
 * A content pack: the pack is fetched (held to the catalog's digest) and its
 * consent document returned with 409 `consent_required` until the person
 * posts back the hash of what they read; then its rule sets become the firm's
 * and the install is recorded with them. A pack that would replace a set the
 * firm made, or another publisher's, is refused whole (409 `content_conflict`).
 *
 * Either is refused (403 `app_revoked`) once a trusted catalog revokes it: a
 * connected app when every version listed is revoked, a pack when '*' is.
 * Allowed on the demo: the sets are the firm's own rows, which the reset puts back.
 */

const FETCHES_PER_PERSON = { limit: 10, windowSeconds: 60 };

export async function POST(req: NextRequest, { params }: { params: Promise<{ appId: string }> }) {
  const session = await getSession();
  if (!session?.user?.notionUserId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const validation = await validateBody(req, catalogInstallSchema);
  if (!validation.success) return validation.response;

  const { appId } = await params;
  const listing = await findCatalogListing(appId);
  if (!listing) return NextResponse.json({ error: 'not_found', message: 'No catalog your Lumilex trusts lists this.' }, { status: 404 });
  const firmId = session.firmId;
  const ip = getClientIP(req);

  if ((await loadLiveInstallations(firmId)).has(appId)) {
    return NextResponse.json({ error: 'already_installed', message: 'Your firm already has this.' }, { status: 409 });
  }

  const revoked = (await loadRevocations()).get(appId);
  if (revoked && isListingRevoked(listing.entry, revoked.versions)) {
    return NextResponse.json({
      error: 'app_revoked',
      message: listing.entry.kind === 'connected'
        ? 'Every version this catalog lists has been revoked.'
        : 'A catalog your Lumilex trusts has revoked this pack.',
    }, { status: 403 });
  }

  if (listing.entry.kind === 'connected') {
    const refused = await refuseInDemo(firmId, CONNECTED_DEMO_REFUSAL);
    if (refused) return refused;
    const feature = await resolveFeature(firmId, 'connected_apps');
    if (!feature.available) {
      return NextResponse.json({ error: 'feature_disabled', reason: feature.reason, message: 'Connected apps aren’t available to your firm.' }, { status: 403 });
    }
    const redirect = catalogInstallRedirect(listing.entry, await firmBaseUrl(firmId));
    logAudit({
      firmId, entityType: 'App', entityId: appId, entityName: listing.entry.name, action: 'catalog_install_started',
      newValue: JSON.stringify({ catalog: listing.catalogId, to: new URL(redirect).host }),
      performedBy: session.user.notionUserId, performedByName: session.user.name, ipAddress: ip,
    });
    return NextResponse.json({ kind: 'connected', redirect });
  }

  if (!checkRateLimit(`catalog-fetch:${session.user.notionUserId}`, FETCHES_PER_PERSON).allowed) {
    return NextResponse.json({ error: 'rate_limited', message: 'Too many tries. Try again in a minute.' }, { status: 429 });
  }
  const content = listing as CatalogListing & { entry: CatalogContentEntry };
  const pack = await fetchContentPack(firmId, content.entry);
  if (!pack.ok) {
    return NextResponse.json(
      { error: pack.error, message: pack.detail, problems: pack.problems ?? [] },
      { status: pack.error === 'content_unreachable' ? 502 : 409 },
    );
  }

  const shown = validation.data.consentHash;
  const plan = await planContentInstall(session, content, pack, shown);
  if (!plan.decision.ok) {
    if (plan.decision.reason === 'consent_stale') {
      return NextResponse.json({
        error: shown ? 'consent_stale' : 'consent_required',
        message: shown ? plan.decision.message : 'Read what it adds, then confirm.',
        consentHash: plan.consentHash, document: plan.document, verified: plan.verified,
      }, { status: 409 });
    }
    return NextResponse.json({ error: plan.decision.reason, message: plan.decision.message }, { status: refusalStatus(plan.decision.reason) });
  }

  const result = await installContentPack({ session, listing: content, pack, plan, ip });
  if (!result.ok) {
    if (result.error === 'content_conflict') {
      return NextResponse.json({
        error: 'content_conflict', ids: result.ids,
        message: `Your firm already has a rule set it did not get from this publisher with the same id: ${result.ids.join(', ')}. Nothing was added.`,
      }, { status: 409 });
    }
    return NextResponse.json({ error: 'state_changed', message: 'Someone changed this while you were deciding. Reload and try again.' }, { status: 409 });
  }
  return NextResponse.json({ kind: 'content', ...result });
}
