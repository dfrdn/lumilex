import { NextResponse, type NextRequest } from 'next/server';
import { getSession } from '@/lib/session';
import { validateBody, manifestCheckSchema } from '@/lib/validation';
import { refuseInDemo } from '@/lib/demo/guard';
import { CONNECTED_DEMO_REFUSAL } from '@/lib/apps/route-change';
import { loadConnectedManifest } from '@/lib/apps/connected';
import { parseConnectedManifest } from '@/lib/apps/connected-manifest';
import { instanceHosts } from '@/lib/webhooks/endpoints';
import { resolveFeature } from '@/lib/firm/features';
import { manifestUrlInstallsAllowed } from '@/lib/apps/instance-policy';
import { mayFetchManifests } from '@/lib/apps/install-rule';
import { consumeSharedLimit, rateLimitHeaders } from '@/lib/rate-limit-shared';

/**
 * POST /api/apps/manifest/check — the in-product manifest validator
 * (docs/rfcs/0001-implementation-spec.md, G4). Give it a manifest address and
 * it fetches it the way an install would (safeFetch, the manifest's own host
 * only); or paste a manifest with the address it will be served from. Either
 * way it answers with every problem, each with a JSON pointer, and installs
 * nothing.
 *
 * A fetch reaches an outside address, so it is held to what an install is:
 * the firm has Connected apps, the instance allows installs by address, the
 * person is one who installs or asks for apps, and ten checks a minute each —
 * counted in the firm's ledger (lib/rate-limit-shared.ts), so the ten hold
 * across every server instance. The demo refuses it.
 */

const FETCHES_PER_PERSON = { limit: 10, windowSeconds: 60 };
export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session?.user?.notionUserId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const validation = await validateBody(req, manifestCheckSchema);
  if (!validation.success) return validation.response;
  const body = validation.data;

  if (body.url) {
    const refused = await refuseInDemo(session.firmId, CONNECTED_DEMO_REFUSAL);
    if (refused) return refused;
    if (!mayFetchManifests(session.user.role)) {
      return NextResponse.json({ error: 'role_cannot_install', message: 'Your role doesn’t install apps.' }, { status: 403 });
    }
    const [feature, allowed] = await Promise.all([resolveFeature(session.firmId, 'connected_apps'), manifestUrlInstallsAllowed()]);
    if (!feature.available) {
      return NextResponse.json({ error: 'feature_disabled', reason: feature.reason, message: 'Connected apps aren’t available to your firm.' }, { status: 403 });
    }
    if (!allowed) {
      return NextResponse.json({ error: 'manifest_url_installs_disabled', message: 'Whoever runs your Lumilex installs apps only from the catalogs it trusts.' }, { status: 403 });
    }
    const spent = await consumeSharedLimit(session.firmId, `manifest-check:${session.user.notionUserId}`, FETCHES_PER_PERSON);
    if (!spent.allowed) {
      return NextResponse.json(
        { error: 'rate_limited', message: 'Too many checks. Try again in a minute.' },
        { status: 429, headers: rateLimitHeaders(spent, FETCHES_PER_PERSON.limit, Date.now()) },
      );
    }
    const loaded = await loadConnectedManifest(session.firmId, body.url);
    if (!loaded.ok) return NextResponse.json({ ok: false, error: loaded.error, problems: loaded.problems });
    return NextResponse.json({ ok: true, id: loaded.manifest.id, name: loaded.manifest.name, host: loaded.host, sha256: loaded.sha256 });
  }

  const checked = parseConnectedManifest(body.manifest, { manifestUrl: body.manifestUrl!, instanceHosts: await instanceHosts(session.firmId) });
  if (!checked.ok) return NextResponse.json({ ok: false, error: 'manifest_invalid', problems: checked.problems });
  return NextResponse.json({ ok: true, id: checked.manifest.id, name: checked.manifest.name, host: checked.host });
}
