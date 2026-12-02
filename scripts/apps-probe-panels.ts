import { generateKeyPairSync, randomBytes, randomUUID, type KeyObject } from 'node:crypto';
import * as http from 'node:http';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createServerClient } from '@supabase/ssr';
import { probeFetch } from './probe-fetch';
import { installForProbe } from './probe-install';
import { removeServiceAccountsForProbe } from './probe-api';
import { FIXTURE_ORIGIN } from './apps-probe-oauth';
import { mintId } from '../lib/ids';
import { signCompactJws } from '../lib/apps/jws';
import { mintContextToken, readContextToken } from '../lib/apps/context-token';
import { parseSigningKey } from '../lib/apps/signing-key';
import { s256Challenge } from '../lib/oauth/pkce';

/**
 * Panels and actions through the real handlers (RFC 0001 phase 2b): two
 * connected apps a partner installs in firm X, one with a panel and an action
 * on matters, and firm Y beside it so a refusal is about firms.
 *
 *   firm X — a partner, a lawyer on matters M1 and M2, a lawyer on
 *            neither; app A (panel + action on matters, principal service)
 *            and app B (a panel on matters)
 *   firm Y — a partner
 *
 * Like the OAuth half, it needs the dev server started with
 * PROBE_MANIFEST_ORIGIN, and it signs contexts of its own (an expired one, one
 * under another key) with the APP_SIGNING_KEY the server holds, which it reads
 * from the same env.
 */

const PREFIX = 'panel-probe-';
const SLUGS = { X: `${PREFIX}x`, Y: `${PREFIX}y` };
const PW = 'Panel-' + Math.random().toString(36).slice(2) + 'A1!';
const A = { host: 'notes.apps.localtest.me', id: 'me.localtest.apps.notes.matter-notes', panelHost: 'panels.notes.apps.localtest.me' };
const B = { host: 'board.apps.localtest.me', id: 'me.localtest.apps.board.matter-board', panelHost: 'board.apps.localtest.me' };

const PERSONAS = {
  partner: { firm: 'X', role: 'partner' },
  lawyer: { firm: 'X', role: 'lawyer' },
  outsider: { firm: 'X', role: 'lawyer' },
  otherPartner: { firm: 'Y', role: 'partner' },
} as const;
type Persona = keyof typeof PERSONAS;
const email = (k: Persona) => `${PREFIX}${k.toLowerCase()}@lumilex.test`;

export const PANEL_CHECKS = [
  'two apps with panels install through the consent page, each pinning its panel hosts',
  'the matter page shows app A’s panel in a sandboxed frame, and its action',
  'the matter page’s Content-Security-Policy frames exactly the installed panel origins, never an action-only host, and no other site may frame it',
  'the panel SDK and the manifest schema are served with no session',
  'the instance publishes its signing keys, and the context verifies against them',
  'a viewer who cannot open the matter gets 404 from the context route, and no context or token is made',
  'a firm-Y partner gets 404 for firm X’s installation',
  'a panel the manifest does not declare at that location is 404',
  'control: the context exchanges for a five-minute, read-only token that acts as the viewer',
  'the exchanged token reads its matter and the matter’s lists',
  'the exchanged token reading another matter is record_out_of_scope',
  'the exchanged token listing without the matter’s filter is record_out_of_scope',
  'the exchanged token writing is refused 403, and nothing is written',
  'a deliverable’s context opens its matter, and a record of another matter in the lookup is refused',
  'the same context twice is invalid_grant',
  'a context presented with app B’s assertion is invalid_client, and the context is not spent',
  'a context re-signed with another key is 401, and an expired one invalid_grant',
  'opening a panel does not count as the viewer connecting the app for themselves',
  'invoking an action is audited, and it returns the action’s address',
  'after uninstall there is no frame, no panel origin in the CSP, and the panel token is refused',
] as const;

type Rec = (name: string, pass: boolean, detail: string) => void;

function png64(): string {
  const b = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
  b.writeUInt32BE(13, 8);
  b.write('IHDR', 12, 'ascii');
  b.writeUInt32BE(64, 16);
  b.writeUInt32BE(64, 20);
  return b.toString('base64');
}

function manifest(app: typeof A, x: string, extra: Record<string, unknown>, scopes: string[]): Record<string, unknown> {
  return {
    manifestVersion: 1,
    id: app.id,
    version: '1.0.0',
    name: app === A ? 'Panel probe notes' : 'Panel probe board',
    publisher: { name: 'Probe Publisher', url: `https://${app.host}`, email: 'probe@lumilex.test' },
    description: 'A fixture app for the panel probe.',
    homepage: `https://${app.host}`,
    privacyPolicy: `https://${app.host}/privacy`,
    support: `https://${app.host}/support`,
    icon: { png_base64: png64() },
    redirectUris: [`https://${app.host}/oauth/callback`],
    jwks: { keys: [{ kty: 'OKP', crv: 'Ed25519', x, kid: 'panel-1' }] },
    principal: 'service',
    serviceRole: 'lawyer',
    scopes: scopes.map((scope) => ({ scope, why: `The probe reads ${scope}.` })),
    disclosures: [{ id: 'probe', to: 'Nowhere', what: 'Nothing leaves the test machine.', purpose: 'A probe.', retention: 'None.', location: 'This machine' }],
    ...extra,
  };
}

const firm: Record<'X' | 'Y', string> = { X: '', Y: '' };
const people: Partial<Record<Persona, string>> = {};
const rec = { client: '', m1: '', m2: '', d1: '', d2: '' };

async function insert(service: SupabaseClient, table: string, row: Record<string, unknown>): Promise<void> {
  const { error } = await service.from(table).insert(row);
  if (error) throw new Error(`fixture insert into ${table} failed: ${error.message}`);
}

async function ensureAuthUser(service: SupabaseClient, address: string): Promise<string> {
  const { data, error } = await service.auth.admin.createUser({ email: address, password: PW, email_confirm: true });
  if (!error) return data.user.id;
  const { data: list } = await service.auth.admin.listUsers({ perPage: 1000 });
  const found = list?.users.find((u) => u.email === address);
  if (!found) throw new Error(`auth user create failed for ${address}: ${error.message}`);
  await service.auth.admin.updateUserById(found.id, { password: PW });
  return found.id;
}

export async function teardownPanels(service: SupabaseClient): Promise<void> {
  const { data: firms } = await service.from('firms').select('id').in('slug', Object.values(SLUGS));
  const ids = (firms ?? []).map((f) => f.id as string);
  await removeServiceAccountsForProbe(service, ids);
  if (ids.length > 0) {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      for (const table of ['notifications', 'audit_log', 'chat_channels', 'team', 'firm_integrations', 'tasks', 'deliverables', 'matters', 'clients']) {
        await service.from(table).delete().in('firm_id', ids);
      }
      const { error } = await service.from('firms').delete().in('id', ids);
      if (!error) break;
      if (attempt === 4) throw new Error(`teardown of firms failed: ${error.message}`);
      await new Promise((r) => setTimeout(r, 1000));
    }
    await service.storage.from('files').remove(ids.flatMap((id) => [`${id}/apps/${A.id}/icon.png`, `${id}/apps/${B.id}/icon.png`]));
  }
  const { data: list } = await service.auth.admin.listUsers({ perPage: 1000 });
  for (const u of list?.users ?? []) {
    if (u.email?.startsWith(PREFIX) && u.email.endsWith('@lumilex.test')) await service.auth.admin.deleteUser(u.id);
  }
}

async function provision(service: SupabaseClient): Promise<void> {
  for (const which of ['X', 'Y'] as const) {
    const { data, error } = await service.from('firms').insert({
      slug: SLUGS[which], name: `Panel Probe Firm ${which}`, short_name: `PP${which}`,
      settings: { features: { connected_apps: true } },
    }).select('id').single();
    if (error) throw new Error(`firm insert failed: ${error.message}`);
    firm[which] = data.id as string;
    await insert(service, 'firm_integrations', { firm_id: firm[which], feature: 'connected_apps', enabled: false, config: {} });
    await installForProbe(service, firm[which], 'connected_apps', 'panel-probe');
  }
  for (const [key, p] of Object.entries(PERSONAS) as [Persona, (typeof PERSONAS)[Persona]][]) {
    const personId = mintId('user');
    await insert(service, 'team', {
      notion_id: personId, person_id: personId, name: `Panel Probe ${key}`, email: email(key), role: p.role, active: true,
      auth_user_id: await ensureAuthUser(service, email(key)), firm_id: firm[p.firm],
    });
    people[key] = personId;
  }
  rec.client = mintId('client');
  await insert(service, 'clients', { notion_id: rec.client, name: 'Panel Probe Client', firm_id: firm.X });
  rec.m1 = mintId('matter');
  rec.m2 = mintId('matter');
  for (const [id, team] of [[rec.m1, [people.lawyer]], [rec.m2, [people.lawyer]]] as const) {
    await insert(service, 'matters', {
      notion_id: id, name: `Panel Probe Matter ${id === rec.m1 ? 1 : 2}`, client_id: rec.client, client_name: 'Panel Probe Client',
      team_person_ids: team, firm_id: firm.X,
    });
  }
  rec.d1 = mintId('deliverable');
  rec.d2 = mintId('deliverable');
  await insert(service, 'deliverables', { notion_id: rec.d1, name: 'Panel Probe Deliverable 1', matter_id: rec.m1, firm_id: firm.X });
  await insert(service, 'deliverables', { notion_id: rec.d2, name: 'Panel Probe Deliverable 2', matter_id: rec.m2, firm_id: firm.X });
}

async function cookieFor(url: string, anon: string, address: string): Promise<string> {
  const jar = new Map<string, string>();
  const client = createServerClient(url, anon, {
    cookies: {
      getAll: () => [...jar].map(([name, value]) => ({ name, value })),
      setAll: (list) => { for (const c of list) jar.set(c.name, c.value); },
    },
  });
  const { error } = await client.auth.signInWithPassword({ email: address, password: PW });
  if (error) throw new Error(`sign-in failed for ${address}: ${error.message}`);
  return [...jar].map(([n, v]) => `${n}=${encodeURIComponent(v)}`).join('; ');
}

interface Reply { status: number; text: string; json: Record<string, unknown> | null; location: string | null; headers: Headers }

export async function runPanelProbe(opts: {
  baseUrl: string;
  supabaseUrl: string;
  anonKey: string;
  service: SupabaseClient;
  record: Rec;
  fail: (name: string, why: string) => void;
}): Promise<void> {
  const { baseUrl, service, record } = opts;
  const reply = async (res: Response): Promise<Reply> => {
    const text = await res.text();
    let json: Record<string, unknown> | null = null;
    try { json = JSON.parse(text); } catch { /* HTML */ }
    return { status: res.status, text, json, location: res.headers.get('location'), headers: res.headers };
  };
  const get = async (path: string, cookie = '') => reply(await probeFetch(`${baseUrl}${path}`, { redirect: 'manual', headers: { cookie } }));
  const json = async (method: string, path: string, cookie: string, body?: unknown, auth?: string) => reply(await probeFetch(`${baseUrl}${path}`, {
    method, redirect: 'manual',
    headers: { cookie, ...(auth ? { Authorization: `Bearer ${auth}` } : {}), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  }));
  const form = async (path: string, body: Record<string, string>, cookie = '') => reply(await probeFetch(`${baseUrl}${path}`, {
    method: 'POST', redirect: 'manual',
    headers: { cookie, origin: baseUrl, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(body).toString(),
  }));
  const show = (r: Reply) => `HTTP ${r.status}${r.location ? ` → ${r.location}` : ''} — ${r.text.replace(/\s+/g, ' ').slice(0, 160)}`;
  const hashes = (r: Reply) => ({
    consent: /data-consent-hash="([^"]*)"/.exec(r.text)?.[1] ?? '',
    sha: /data-manifest-sha256="([^"]*)"/.exec(r.text)?.[1] ?? '',
  });

  console.log('── panels: provisioning firms X and Y ──');
  await teardownPanels(service);
  await provision(service);

  const serve = new Map<string, unknown>();
  const origin = new URL(FIXTURE_ORIGIN);
  const server = http.createServer((req, res) => {
    const body = serve.get(req.url ?? '');
    if (body === undefined) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(body));
  });
  try {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(Number(origin.port || 80), origin.hostname, () => resolve());
    });
  } catch (err) {
    for (const name of PANEL_CHECKS) opts.fail(name, `the fixture publisher could not listen on ${FIXTURE_ORIGIN}: ${(err as Error).message}`);
    await teardownPanels(service);
    return;
  }

  try {
    const keyA = generateKeyPairSync('ed25519');
    const keyB = generateKeyPairSync('ed25519');
    const xOf = (k: { publicKey: KeyObject }) => (k.publicKey.export({ format: 'jwk' }) as { x: string }).x;
    const panelA = { id: 'notes', location: 'matter', title: 'Matter notes', url: `https://${A.panelHost}/matter`, height: 280 };
    const deliverablePanel = { id: 'deliverable-notes', location: 'deliverable', title: 'Notes', url: `https://${A.panelHost}/deliverable`, height: 200 };
    const actionA = { id: 'open', location: 'matter', label: 'Open notes', url: `https://${A.host}/actions/open` };
    serve.set(`/${A.host}/lumilex.json`, manifest(A, xOf(keyA), { panels: [panelA, deliverablePanel], actions: [actionA] },
      ['deliverables:read', 'matters:read', 'tasks:read', 'tasks:write']));
    serve.set(`/${B.host}/lumilex.json`, manifest(B, xOf(keyB), {
      panels: [{ id: 'board', location: 'matter', title: 'Board', url: `https://${B.panelHost}/m`, height: 200 }],
    }, ['matters:read']));

    const c = Object.fromEntries(await Promise.all(
      (Object.keys(PERSONAS) as Persona[]).map(async (k) => [k, await cookieFor(opts.supabaseUrl, opts.anonKey, email(k))]),
    )) as Record<Persona, string>;
    let i = 0;
    const next = () => PANEL_CHECKS[i++];

    // 1. Install both, as a partner, through the consent page.
    const installApp = async (app: typeof A, scope: string) => {
      const q = new URLSearchParams({
        response_type: 'code', client_id: app.id, manifest_url: `https://${app.host}/lumilex.json`,
        redirect_uri: `https://${app.host}/oauth/callback`, scope, state: `st-${randomUUID()}`,
        code_challenge: s256Challenge(randomBytes(32).toString('base64url')), code_challenge_method: 'S256', grant: 'install',
      }).toString();
      const page = await get(`/oauth/authorize?${q}`, c.partner);
      const h = hashes(page);
      const post = await form('/api/oauth/authorize', { query: q, decision: 'allow', agree: 'on', consent_hash: h.consent, manifest_sha256: h.sha }, c.partner);
      const { data } = await service.from('app_installations').select('id, status, panel_hosts')
        .eq('firm_id', firm.X).eq('app_id', app.id).neq('status', 'removed').maybeSingle();
      return { post, row: data as { id: string; status: string; panel_hosts: string[] } | null, page };
    };
    const ia = await installApp(A, 'deliverables:read matters:read tasks:read tasks:write');
    const ib = await installApp(B, 'matters:read');
    const instA = ia.row;
    const instB = ib.row;
    record(next(), instA?.status === 'active' && instB?.status === 'active'
      && JSON.stringify(instA.panel_hosts) === JSON.stringify([A.host, A.panelHost].sort())
      && JSON.stringify(instB.panel_hosts) === JSON.stringify([B.panelHost]) && ia.page.text.includes(A.panelHost),
      `A ${show(ia.post)} ${JSON.stringify(instA)}; B ${show(ib.post)} ${JSON.stringify(instB)}`);
    if (!instA || !instB) {
      for (const name of PANEL_CHECKS.slice(1)) opts.fail(name, 'the apps did not install');
      return;
    }

    // 2–3. The matter page.
    const page = await get(`/dashboard/matters/${rec.m1}`, c.lawyer);
    const frameTag = /<iframe[^>]*src="https:\/\/panels\.notes\.apps\.localtest\.me\/matter"[^>]*>/.exec(page.text)?.[0] ?? '';
    record(next(), page.status === 200 && /sandbox="allow-scripts allow-forms allow-same-origin allow-popups allow-popups-to-escape-sandbox"/.test(frameTag)
      && /referrerpolicy="no-referrer"/i.test(frameTag) && new RegExp(`From (?:<!-- -->)?${A.host.replace(/\./g, '\\.')}`).test(page.text)
      && page.text.includes('data-app-action="open"'),
      `HTTP ${page.status}; frame ${frameTag.slice(0, 200) || 'none'}`);
    const csp = page.headers.get('content-security-policy') ?? '';
    const framed = (csp.match(/frame-src ([^;]*)/)?.[1] ?? '').split(' ').filter((s) => s.endsWith('.apps.localtest.me'));
    record(next(), csp.includes("frame-ancestors 'self'")
      && JSON.stringify(framed.sort()) === JSON.stringify([`https://${A.panelHost}`, `https://${B.panelHost}`].sort())
      && !framed.includes(`https://${A.host}`),
      csp);

    // The SDK a panel loads is a cross-site request, so it carries no session.
    const sdk = await get('/sdk/lumilex-panel.js');
    const schema = await get('/schemas/app-manifest.v1.json');
    record(next(), sdk.status === 200 && /javascript/.test(sdk.headers.get('content-type') ?? '')
      && sdk.text.includes('lumilex:ready') && Buffer.byteLength(sdk.text) < 2048
      && schema.status === 200 && /json/.test(schema.headers.get('content-type') ?? '') && !!schema.json,
      `sdk HTTP ${sdk.status} ${sdk.headers.get('content-type')} ${Buffer.byteLength(sdk.text)} B${sdk.location ? ` → ${sdk.location}` : ''}; schema HTTP ${schema.status} ${schema.headers.get('content-type')}${schema.location ? ` → ${schema.location}` : ''}`);

    // 4. The context, and the keys it verifies against.
    const ctx = (cookie: string, over: Record<string, unknown> = {}, inst = instA.id) =>
      json('POST', `/api/apps/installations/${inst}/context`, cookie, { location: 'matter', recordId: rec.m1, purpose: 'panel', placementId: 'notes', ...over });
    const first = await ctx(c.lawyer);
    const jwks = await get('/.well-known/lumilex/jwks.json');
    const discovery = await get('/.well-known/lumilex.json');
    const token1 = (first.json?.token as string) ?? '';
    const read = readContextToken(token1, { jwks: jwks.json as never, issuer: new URL(baseUrl).origin });
    record(next(), first.status === 200 && jwks.status === 200 && read.ok && read.claims.aud === A.id
      && read.claims.rec.id === rec.m1 && !JSON.stringify(read.claims).includes(people.lawyer ?? '~')
      && discovery.json?.jwks_url === `${baseUrl}/.well-known/lumilex/jwks.json` && first.headers.get('cache-control') === 'no-store',
      `${show(first)}; jwks ${jwks.status}; ${read.ok ? 'verifies' : read.reason}`);

    // 5–7. Refusals that make nothing.
    const tokensBefore = (await service.from('api_tokens').select('id', { count: 'exact', head: true }).eq('firm_id', firm.X)).count ?? 0;
    const outsider = await ctx(c.outsider);
    const tokensAfter = (await service.from('api_tokens').select('id', { count: 'exact', head: true }).eq('firm_id', firm.X)).count ?? 0;
    record(next(), outsider.status === 404 && !outsider.json?.token && tokensAfter === tokensBefore, `${show(outsider)}; tokens ${tokensBefore} → ${tokensAfter}`);
    const crossFirm = await ctx(c.otherPartner);
    record(next(), crossFirm.status === 404 && !crossFirm.json?.token, show(crossFirm));
    const undeclared = await ctx(c.lawyer, { location: 'client', recordId: rec.client });
    const wrongId = await ctx(c.lawyer, { placementId: 'nope' });
    record(next(), undeclared.status === 404 && wrongId.status === 404, `${show(undeclared)}; ${show(wrongId)}`);

    // 8. The exchange.
    const aud = `${baseUrl}/api/oauth/token`;
    const now = () => Math.floor(Date.now() / 1000);
    const assertion = (app: typeof A, key: KeyObject) =>
      signCompactJws({ iss: app.id, sub: app.id, aud, iat: now(), exp: now() + 120, jti: randomUUID() }, key, 'panel-1');
    const exchange = (context: string, app = A, key = keyA.privateKey) => form('/api/oauth/token', {
      grant_type: 'urn:ietf:params:oauth:grant-type:token-exchange',
      subject_token: context,
      subject_token_type: 'urn:ietf:params:oauth:token-type:jwt',
      client_assertion_type: 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer',
      client_assertion: assertion(app, key),
    });
    const ex = await exchange(token1);
    const panelToken = (ex.json?.access_token as string) ?? '';
    const me = await json('GET', '/api/v1/me', '', undefined, panelToken);
    const meP = me.json?.principal as { kind?: string; id?: string } | undefined;
    const { data: delegate } = await service.from('service_accounts').select('id, kind, acts_as_person_id').eq('id', meP?.id ?? '~').maybeSingle();
    const scopes = String(ex.json?.scope ?? '').split(' ');
    record(next(), ex.status === 200 && /^lmx_at_/.test(panelToken) && ex.json?.expires_in === 300 && !('refresh_token' in (ex.json ?? {}))
      && scopes.every((s) => s.endsWith(':read')) && !scopes.includes('tasks:write') && me.status === 200
      && delegate?.kind === 'delegate' && delegate.acts_as_person_id === people.lawyer,
      `${show(ex)}; me ${show(me)}`);

    // 9–12. What the token reaches.
    const call = (path: string, method = 'GET', body?: unknown) => json(method, `/api/v1${path}`, '', body, panelToken);
    const own = await call(`/matters/${rec.m1}`);
    const ownList = await call(`/deliverables?matter_id=${rec.m1}`);
    const ownTasks = await call(`/tasks?matter_id=${rec.m1}`);
    record(next(), own.status === 200 && ownList.status === 200 && ownTasks.status === 200
      && ((ownList.json?.data as { id: string }[] | undefined) ?? []).some((d) => d.id === rec.d1),
      `${show(own)}; ${show(ownList)}; ${show(ownTasks)}`);
    const otherMatter = await call(`/matters/${rec.m2}`);
    record(next(), otherMatter.status === 403 && otherMatter.json?.code === 'record_out_of_scope', show(otherMatter));
    const unfiltered = await call('/deliverables');
    const people_ = await call('/people');
    record(next(), unfiltered.status === 403 && unfiltered.json?.code === 'record_out_of_scope' && people_.status === 403,
      `${show(unfiltered)}; ${show(people_)}`);
    const tasksBefore = (await service.from('tasks').select('notion_id', { count: 'exact', head: true }).eq('firm_id', firm.X)).count ?? 0;
    const write = await call('/tasks', 'POST', { matter_id: rec.m1, name: 'Panel probe task' });
    const tasksAfter = (await service.from('tasks').select('notion_id', { count: 'exact', head: true }).eq('firm_id', firm.X)).count ?? 0;
    record(next(), write.status === 403 && tasksAfter === tasksBefore, `${show(write)}; tasks ${tasksBefore} → ${tasksAfter}`);

    // 13. A deliverable's context opens its matter.
    const dctx = await ctx(c.lawyer, { location: 'deliverable', recordId: rec.d1, placementId: 'deliverable-notes' });
    const dex = await exchange((dctx.json?.token as string) ?? '');
    const dtoken = (dex.json?.access_token as string) ?? '';
    const dOwn = await json('GET', `/api/v1/deliverables/${rec.d1}`, '', undefined, dtoken);
    const dOther = await json('GET', `/api/v1/deliverables/${rec.d2}`, '', undefined, dtoken);
    record(next(), dex.status === 200 && JSON.stringify(dex.json?.record) === JSON.stringify({ type: 'matter', id: rec.m1 })
      && dOwn.status === 200 && dOther.status === 403 && dOther.json?.code === 'record_out_of_scope',
      `${show(dex)}; own ${dOwn.status}; other ${show(dOther)}`);

    // 14–16. Contexts that must not trade.
    const replay = await exchange(token1);
    record(next(), replay.status === 400 && replay.json?.error === 'invalid_grant', show(replay));
    const fresh = await ctx(c.lawyer);
    const freshToken = (fresh.json?.token as string) ?? '';
    const asB = await exchange(freshToken, B, keyB.privateKey);
    const thenA = await exchange(freshToken);
    record(next(), asB.status === 401 && asB.json?.error === 'invalid_client' && thenA.status === 200, `${show(asB)}; then as A ${thenA.status}`);
    const fake = parseSigningKey(generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64'));
    const forged = mintContextToken({
      firmId: firm.X, installation: { id: instA.id, appId: A.id }, viewerPersonId: people.lawyer!, record: { type: 'matter', id: rec.m2 }, purpose: 'panel',
    }, { signer: fake, issuer: new URL(baseUrl).origin }).token;
    const forgedEx = await exchange(forged);
    const expired = mintContextToken({
      firmId: firm.X, installation: { id: instA.id, appId: A.id }, viewerPersonId: people.lawyer!, record: { type: 'matter', id: rec.m1 }, purpose: 'panel',
    }, { issuer: new URL(baseUrl).origin, now: now() - 600 }).token;
    const expiredEx = await exchange(expired);
    record(next(), forgedEx.status === 401 && forgedEx.json?.error === 'invalid_token' && expiredEx.status === 400 && expiredEx.json?.error === 'invalid_grant',
      `forged ${show(forgedEx)}; expired ${show(expiredEx)}`);

    // 17. Not a grant.
    const grant = await json('GET', `/api/apps/installations/${instA.id}/my-grant`, c.lawyer);
    record(next(), grant.status === 200 && grant.json?.granted === false, show(grant));

    // 18. An action.
    const act = await ctx(c.lawyer, { purpose: 'action', placementId: 'open' });
    await new Promise((r) => setTimeout(r, 1500));
    const { data: audits } = await service.from('audit_log').select('entity_type, action, performed_by').eq('firm_id', firm.X).eq('entity_type', 'AppAction');
    record(next(), act.status === 200 && act.json?.url === actionA.url && typeof act.json?.token === 'string'
      && (audits ?? []).some((a) => a.action === 'invoked' && a.performed_by === people.lawyer),
      `${show(act)}; audit ${JSON.stringify(audits)}`);

    // 19. Uninstall.
    const removed = await json('POST', `/api/apps/${A.id}/uninstall`, c.partner, { confirm: true });
    const after = await get(`/dashboard/matters/${rec.m1}`, c.lawyer);
    const afterCsp = after.headers.get('content-security-policy') ?? '';
    const afterCall = await call(`/matters/${rec.m1}`);
    record(next(), removed.status === 200 && after.status === 200 && !after.text.includes(A.panelHost) && !afterCsp.includes(A.panelHost)
      && afterCsp.includes(B.panelHost) && afterCall.status === 401,
      `${show(removed)}; page frame ${after.text.includes(A.panelHost)}; csp ${afterCsp}; token ${afterCall.status}`);
  } finally {
    await new Promise<void>((r) => server.close(() => r()));
    await teardownPanels(service);
  }
}
