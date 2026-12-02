import './load-env';
import './probe-websocket';
import { getSupabase } from '../lib/supabase';
import { getServiceDbForFirm } from '../lib/tenancy/service-db';
import * as http from 'node:http';
import { probeFetch } from './probe-fetch';
import { checkInternalSpec, internalConsentDocument } from '../lib/apps/internal';
import { consentHash as hashConsent } from '../lib/apps/consent-hash';

/**
 * The public demo's guards, through the real handlers:
 *
 *   npx tsx scripts/demo-probe.ts        # needs a dev server with LUMILEX_INSTANCE_ROLE=demo
 *
 * The one-click sign-in must hand out a registered persona on the demo host
 * and nothing anywhere else; a signed-in persona must be refused everything
 * lib/demo/guard.ts refuses and still allowed ordinary work. Every refusal is
 * paired with a control that must succeed, so a broken session — which would
 * refuse everything — cannot pass as security.
 *
 * Requests go to `demo.localhost` (the demo firm's local domain, added by
 * scripts/demo/build.ts) or `localhost` (the dev firm), on the port of
 * PROBE_BASE_URL (default http://localhost:3000). Addressed by URL, not by an
 * overridden Host header: fetch drops that header, and a probe whose requests
 * all silently arrive as localhost passes every refusal for the wrong reason.
 * It needs the demo firm built; it changes nothing it does not put back.
 *
 * Deliberately not driven here: set-password's own-firm check. The only other
 * firm with staff on this project is the dev firm, whose login is a real
 * person's, and a deny attempt that would have worked would reset it.
 */

const BASE = process.env.PROBE_BASE_URL ?? 'http://localhost:3000';
const DEMO_HOST = 'demo.localhost';
const OTHER_HOST = 'localhost';

const results: { name: string; pass: boolean; detail: string }[] = [];
function record(name: string, pass: boolean, detail = ''): void {
  results.push({ name, pass, detail });
  console.log(`  ${pass ? 'PASS' : 'FAIL'}  ${name}${pass || !detail ? '' : ` — ${detail}`}`);
}

async function request(
  path: string,
  { host, cookie, method = 'GET', body }: { host: string; cookie?: string; method?: string; body?: unknown },
): Promise<Response> {
  const url = new URL(path, BASE);
  url.hostname = host;
  return probeFetch(url.toString(), {
    method,
    redirect: 'manual',
    headers: {
      ...(cookie ? { cookie } : {}),
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

function authCookies(res: Response): string {
  return res.headers
    .getSetCookie()
    .map((c) => c.split(';')[0])
    .filter((c) => /^sb-.*-auth-token/.test(c) && !c.endsWith('='))
    .join('; ');
}

/** Probe requests are recorded like a visitor's; they are deleted at the end of the run. */
const PROBE_EMAIL = `probe-${Date.now()}@lumilex.example`;

/** Asks for access through the form, as a visitor does, and signs in as `as`. */
async function signIn(host: string, as: string): Promise<{ res: Response; cookie: string; access: string }> {
  const url = new URL('/api/auth/demo', BASE);
  url.hostname = host;
  const res = await probeFetch(url.toString(), {
    method: 'POST',
    redirect: 'manual',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ name: 'Demo Probe', email: PROBE_EMAIL, position: 'Probe', as }).toString(),
  });
  const access = res.headers
    .getSetCookie()
    .map((c) => c.split(';')[0])
    .find((c) => c.startsWith('lumilex_demo_access=')) ?? '';
  return { res, cookie: authCookies(res), access };
}

function location(res: Response): string {
  return new URL(res.headers.get('location') ?? '', BASE).pathname;
}

async function refusedInDemo(name: string, res: Response): Promise<void> {
  const text = await res.text();
  record(name, res.status === 403 && /isn’t available in the demo/.test(text), `${res.status} ${text.slice(0, 120)}`);
}

async function connectedAppRefusals(P: { host: string; cookie: string }): Promise<void> {
  const hits: string[] = [];
  const origin = process.env.PROBE_MANIFEST_ORIGIN ? new URL(process.env.PROBE_MANIFEST_ORIGIN) : null;
  const server = origin ? http.createServer((req, res) => { hits.push(req.url ?? ''); res.writeHead(404); res.end(); }) : null;
  if (server && origin) await new Promise<void>((r) => server.listen(Number(origin.port || 80), origin.hostname, () => r()));
  try {
    const manifestUrl = 'https://notifier.apps.localtest.me/lumilex.json';
    const query = new URLSearchParams({
      response_type: 'code', client_id: 'me.localtest.apps.notifier.hearing-notifier', manifest_url: manifestUrl,
      redirect_uri: 'https://notifier.apps.localtest.me/oauth/callback', state: 'demo-probe',
      code_challenge: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM', code_challenge_method: 'S256',
    }).toString();
    const page = await request(`/oauth/authorize?${query}`, P);
    const html = await page.text();
    record('the authorize page refuses on the demo, before any manifest is fetched',
      page.status === 200 && /data-oauth-error="demo"/.test(html) && hits.length === 0,
      `${page.status}; publisher hits ${hits.length}${origin ? '' : ' (PROBE_MANIFEST_ORIGIN unset: the refusal alone is checked)'}`);
    const url = new URL('/api/oauth/authorize', BASE);
    url.hostname = DEMO_HOST;
    const posted = await probeFetch(url.toString(), {
      method: 'POST', redirect: 'manual',
      headers: { cookie: P.cookie, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ query, decision: 'allow', agree: 'on' }).toString(),
    });
    await refusedInDemo('connecting an outside app', posted);
    await refusedInDemo('checking a manifest by its address (an outbound fetch)', await request('/api/apps/manifest/check', {
      ...P, method: 'POST', body: { url: manifestUrl },
    }));
    record('…and the publisher was never asked for anything', hits.length === 0, `hits ${hits.join(', ')}`);
    const someInstallation = '00000000-0000-4000-8000-000000000000';
    const own = await request(`/api/apps/installations/${someInstallation}/my-grant`, { ...P, method: 'DELETE' });
    const text = await own.text();
    record('control: ending your own grant reaches the handler on the demo', own.status === 404 && !/demo/.test(text), `${own.status} ${text.slice(0, 120)}`);
  } finally {
    if (server) await new Promise<void>((r) => server.close(() => r()));
  }
}

/**
 * The catalog on the demo (RFC 0001 phase 3): a connected app from the catalog
 * is refused like any outside app, and a content pack reaches the handler,
 * because its rule sets are the firm's own rows, which the reset puts back.
 * A catalog is seeded straight into the cache for the length of the check
 * (nothing is fetched to list it) and deleted after; the pack's address is a
 * fixture host, so the control ends at the fetch, never at the demo guard.
 */
async function catalogRefusals(P: { host: string; cookie: string }): Promise<void> {
  const service = getSupabase();
  const url = 'https://demo-probe.catalog.example/catalog.json';
  const host = 'demo-probe.apps.localtest.me';
  const prefix = host.split('.').reverse().join('.');
  const sha = 'a'.repeat(64);
  await service.from('platform_catalogs').delete().eq('url', url);
  const { data: catalog, error } = await service.from('platform_catalogs').insert({
    name: 'Demo probe catalog', url, added_by: '00000000-0000-4000-8000-000000000000',
    public_keys: [{ kid: 'demo-probe', ed25519_spki_b64: 'MCowBQYDK2VwAyEAGb9ECWmEzf6FQbrBZ9w7lshQhqowtrbLDFw4rXAxZuE=' }],
  }).select('id').single();
  if (error || !catalog) {
    record('fixture: a catalog is seeded for the demo checks', false, error?.message ?? '');
    return;
  }
  try {
    await service.from('platform_catalog_cache').insert({
      catalog_id: catalog.id, sha256: sha, sequence: 1, verified_kid: 'demo-probe',
      expires_at: new Date(Date.now() + 86_400_000).toISOString(), fetched_at: new Date().toISOString(),
      body: {
        format: 'lumilex.catalog/1', issued_at: new Date().toISOString(), expires_at: new Date(Date.now() + 86_400_000).toISOString(),
        sequence: 1, revoked: [],
        publishers: [{ id: 'demo-probe', name: 'Demo probe publisher', verified_domain: host }],
        apps: [
          {
            id: `${prefix}.notifier`, kind: 'connected', publisher: 'demo-probe', name: 'Demo probe app', summary: 'A fixture.',
            categories: [], install_url: `https://${host}/install`,
            versions: [{ version: '1.0.0', manifest_url: `https://${host}/lumilex.json`, sha256: sha }],
          },
          {
            id: `${prefix}.pack`, kind: 'content', publisher: 'demo-probe', name: 'Demo probe pack', summary: 'A fixture.',
            categories: [], content: { format: 'lumilex.rule-set/1', url: `https://${host}/pack.json`, sha256: sha },
          },
        ],
      },
    });
    await refusedInDemo('installing an outside app from the catalog', await request(`/api/apps/catalog/${prefix}.notifier/install`, {
      ...P, method: 'POST', body: {},
    }));
    const pack = await request(`/api/apps/catalog/${prefix}.pack/install`, { ...P, method: 'POST', body: {} });
    const text = await pack.text();
    record('control: adding a content pack from the catalog reaches the handler on the demo',
      pack.status !== 403 && /content_unreachable|consent_required/.test(text), `${pack.status} ${text.slice(0, 120)}`);
  } finally {
    await service.from('platform_catalogs').delete().eq('id', catalog.id);
  }
}

async function main() {
  const service = getSupabase();
  const { data: firm } = await service.from('firms').select('id, settings').eq('slug', 'demo').maybeSingle();
  if (!firm) throw new Error('No demo firm — run scripts/demo/build.ts first.');
  const db = getServiceDbForFirm(firm.id);

  console.log('── the one-click sign-in ──');
  const off = await signIn(OTHER_HOST, 'partner');
  record('refused on a host that is not the demo firm’s', location(off.res) === '/login' && !off.cookie,
    `${off.res.status} → ${location(off.res)}`);
  for (const as of ['super_user', 'lawyer-but-not-a-role', 'person-id']) {
    const r = await signIn(DEMO_HOST, as);
    record(`refused for ?as=${as}`, location(r.res) === '/login' && !r.cookie, `${r.res.status} → ${location(r.res)}`);
  }
  const partner = await signIn(DEMO_HOST, 'partner');
  record('control: the partner persona signs in and lands on /', location(partner.res) === '/' && !!partner.cookie,
    `${partner.res.status} → ${location(partner.res)}`);
  const admin = await signIn(DEMO_HOST, 'admin');
  record('control: the admin persona signs in', !!admin.cookie, `${admin.res.status}`);

  console.log('── access requires the request ──');
  const bare = await request('/api/auth/demo?as=partner', { host: DEMO_HOST });
  record('the one-click link without an access cookie lands on the form', location(bare) === '/login' && !authCookies(bare),
    `${bare.status} → ${location(bare)}`);
  const forged = await request('/api/auth/demo?as=partner', { host: DEMO_HOST, cookie: 'lumilex_demo_access=3f2b7c1e-8d4a-4c6b-9e2f-1a2b3c4d5e6f' });
  record('a forged access cookie is refused', location(forged) === '/login' && !authCookies(forged), `${forged.status}`);
  const incomplete = await request('/api/auth/demo', { host: DEMO_HOST, method: 'POST' });
  record('an empty request is refused', location(incomplete) === '/login' && !authCookies(incomplete), `${incomplete.status}`);
  const switched = await request('/api/auth/demo?as=finance', { host: DEMO_HOST, cookie: partner.access });
  record('control: with the access cookie the one-click switch signs in', location(switched) === '/' && !!authCookies(switched),
    `${switched.status} → ${location(switched)}`);
  if (!partner.cookie || !admin.cookie) {
    console.log('\nNo persona session — the rest of the probe cannot run. Is the server in demo mode?');
    process.exit(1);
  }
  const P = { host: DEMO_HOST, cookie: partner.cookie };
  const A = { host: DEMO_HOST, cookie: admin.cookie };

  async function consentHashOf(appId: string): Promise<string | undefined> {
    const res = await request(`/api/apps/${appId}/consent`, P);
    const { consentHash } = (await res.json().catch(() => ({}))) as { consentHash?: string };
    record(`control: the partner reads the ${appId} consent screen`, res.status === 200 && !!consentHash, `${res.status}`);
    return consentHash;
  }

  async function removeAndRestore(appId: string, name: string): Promise<void> {
    await consentHashOf(appId);
    let removed: Response | null = null;
    let reinstalled: Response | null = null;
    try {
      removed = await request(`/api/apps/${appId}/uninstall`, { ...P, method: 'POST', body: { confirm: true } });
    } finally {
      if (!removed || removed.status === 200) {
        const hash = await consentHashOf(appId);
        reinstalled = await request(`/api/apps/${appId}/install`, { ...P, method: 'POST', body: { consentHash: hash } });
      }
    }
    record(`control: the partner removes ${name} and puts it back`, removed?.status === 200 && reinstalled?.status === 200,
      `uninstall ${removed?.status ?? 'threw'}; install ${reinstalled?.status ?? 'not attempted'}`);
  }

  console.log('── ordinary work is allowed ──');
  const profile = await request('/api/user/profile', P);
  const me = (await profile.json().catch(() => ({}))) as { nickname?: string; email?: string };
  record('control: the persona reads its own profile', profile.status === 200, `${profile.status}`);
  const patched = await request('/api/user/profile', { ...P, method: 'PATCH', body: { nickname: 'Probe' } });
  record('control: the persona edits its own nickname', patched.status === 200, `${patched.status}`);
  await request('/api/user/profile', { ...P, method: 'PATCH', body: { nickname: me.nickname ?? '' } });

  // Rule sets are the firm's own rows since 20261130_rule_sets_per_firm.sql,
  // so the reset puts them back: adding one is ordinary work. A set that comes
  // with Lumilex is read-only everywhere, the demo included.
  const created = await request('/api/partner/rules', {
    ...P, method: 'POST', body: { name: 'Probe rule set', triggerEventLabel: 'Receipt of order', applicableMatterTypes: ['Litigation'], deadlines: [] },
  });
  const { data: probeSet } = (await created.json().catch(() => ({}))) as { data?: { id?: string } };
  record('control: the partner adds a firm rule set', created.status === 201 && !!probeSet?.id, `${created.status}`);
  if (probeSet?.id) await request(`/api/partner/rules?id=${encodeURIComponent(probeSet.id)}`, { ...P, method: 'DELETE' });
  const { data: contentSet } = await db.from('rule_sets').select('id').eq('source', 'content').limit(1).maybeSingle();
  const edit = await request('/api/partner/rules', { ...P, method: 'PATCH', body: { id: contentSet?.id ?? 'none', name: 'Probe rename' } });
  const editText = await edit.text();
  record('a rule set that comes with Lumilex cannot be edited (409)', !!contentSet && edit.status === 409 && /content_rule_set/.test(editText),
    `${edit.status} ${editText.slice(0, 120)}`);

  console.log('── what the demo refuses ──');
  await refusedInDemo('changing the persona’s password', await request('/api/user/change-password', {
    ...P, method: 'POST', body: { currentPassword: 'x-Probe-1234', newPassword: 'y-Probe-1234', confirmPassword: 'y-Probe-1234' },
  }));
  await refusedInDemo('setting a colleague’s password', await request('/api/auth/set-password', {
    ...P, method: 'POST', body: { email: me.email, password: 'Probe-Password-1234' },
  }));
  const { data: client } = await db.from('clients').select('notion_id').limit(1).maybeSingle();
  await refusedInDemo('inviting a portal user', await request(`/api/clients/${client?.notion_id ?? 'none'}/users`, {
    ...P, method: 'POST', body: { email: 'probe@client.example', name: 'Probe Client' },
  }));
  await refusedInDemo('writing a global table through the admin tables', await request('/api/admin/ph_holidays', {
    ...A, method: 'POST', body: { row: { name: 'Probe Day', date: '2099-01-01' } },
  }));

  // Installing an app that sends data out can't be put back by the reset (the
  // data has left) and AI apps spend the platform's own key. The body carries
  // the real consent hash, so only the demo guard stands in the way.
  const consent = await request('/api/apps/drafting/consent', P);
  const { consentHash } = (await consent.json().catch(() => ({}))) as { consentHash?: string };
  record('control: the partner reads the Drafting Studio consent screen', consent.status === 200 && !!consentHash,
    `${consent.status}`);
  await refusedInDemo('installing an app that sends data outside the firm', await request('/api/apps/drafting/install', {
    ...P, method: 'POST', body: { consentHash },
  }));

  // Trademarks installs on the demo because its one disclosure, emailing a
  // client report through Resend, is granted separately; that grant is what
  // the demo refuses, since a sent email cannot be put back.
  const tmHash = await consentHashOf('trademarks');
  await refusedInDemo('granting the client report email', await request('/api/apps/trademarks/disclosures/resend-client-report', {
    ...P, method: 'POST', body: { consentHash: tmHash },
  }));

  // The firm's own apps: an internal app's service account is an auth user
  // and a key is a way in from outside, neither of which the reset can take
  // back. Both are refused before anything is read or written; listing keys
  // only reads, so it reaches the handler (an unknown installation is a 404).
  const internalSpec = checkInternalSpec({
    name: 'Demo probe app', scopes: ['tasks:read'], role: 'lawyer', disclosure: 'A demo probe; nothing is created',
  });
  if (!internalSpec.ok) throw new Error(internalSpec.problems.join());
  await refusedInDemo('creating an internal app (API access)', await request('/api/apps/internal', {
    ...P, method: 'POST', body: { ...internalSpec.spec, consentHash: hashConsent(internalConsentDocument(internalSpec.spec)) },
  }));
  const someInstallation = '00000000-0000-4000-8000-000000000000';
  await refusedInDemo('making an API key', await request(`/api/apps/installations/${someInstallation}/keys`, {
    ...P, method: 'POST', body: { name: 'Demo probe key', expiresInDays: 30 },
  }));
  {
    const listed = await request(`/api/apps/installations/${someInstallation}/keys`, P);
    const text = await listed.text();
    record('control: listing an app’s keys reaches the handler on the demo', listed.status === 404 && !/demo/.test(text),
      `${listed.status} ${text.slice(0, 120)}`);
  }
  // A webhook sends the firm's events to a server outside it, which the reset
  // cannot call back. Refused before the body is read; listing reaches the handler.
  await refusedInDemo('adding a webhook endpoint', await request(`/api/apps/installations/${someInstallation}/webhooks`, {
    ...P, method: 'POST', body: { url: 'https://hooks.example.com/in', events: ['task.created'] },
  }));
  {
    const listed = await request(`/api/apps/installations/${someInstallation}/webhooks`, P);
    const text = await listed.text();
    record('control: listing an app’s webhooks reaches the handler on the demo', listed.status === 404 && !/demo/.test(text),
      `${listed.status} ${text.slice(0, 120)}`);
  }

  // An app from outside: connecting it fetches its maker's manifest and would
  // send the firm's data to its maker. Refused before the manifest is fetched,
  // which the fixture publisher (scripts/apps-probe-oauth.ts) proves by seeing
  // no request when the dev server is in probe mode. A person ending their own
  // grant only narrows, so it reaches the handler.
  await connectedAppRefusals(P);
  await catalogRefusals(P);

  // A practice area sends nothing out by being installed, and the reset puts
  // back whatever the firm had: removing and reinstalling one is ordinary
  // work. Each is put back whatever happens, so the probe leaves the demo as
  // it found it.
  await removeAndRestore('cases', 'Cases');
  await removeAndRestore('trademarks', 'Trademarks');

  await service.from('demo_access_requests').delete().eq('email', PROBE_EMAIL);

  const failures = results.filter((r) => !r.pass);
  console.log(`\n${results.length - failures.length}/${results.length} checks pass`);
  if (failures.length) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
