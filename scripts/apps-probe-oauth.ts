import { createHmac, generateKeyPairSync, randomBytes, randomUUID, type KeyObject } from 'node:crypto';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createServerClient } from '@supabase/ssr';
import { probeFetch } from './probe-fetch';
import { installForProbe } from './probe-install';
import { removeServiceAccountsForProbe } from './probe-api';
import { mintId } from '../lib/ids';
import { signCompactJws } from '../lib/apps/jws';
import { s256Challenge } from '../lib/oauth/pkce';
import {
  checkCallback, discover, exchangeCode, generateSigningKey, publishedManifest, startAuthorization, TokenStore,
} from '../examples/notifier/src/connect';
import { lumilex as notifierClient } from '../examples/notifier/src/lumilex';
import { verifyDelivery } from '../examples/notifier/src/verify';
import { readFileSync } from 'node:fs';

/**
 * Connected apps through the real handlers (RFC 0001 phase 2a): the OAuth
 * matrix of scripts/apps-probe.ts, in its own firms.
 *
 *   firm O — entitled to Connected apps, with it installed: a partner, an
 *            admin, a lawyer (on one matter of two) and a super_user
 *            and a liaison officer
 *   firm Q — a partner, with Connected apps too: a refusal there is about
 *            firms, never about Q lacking the feature
 *
 * The publisher is a fixture server on this machine. A dev server started with
 * PROBE_MANIFEST_ORIGIN naming it (and not a production build) fetches
 * manifests on hosts under `.apps.localtest.me` from it, through safeFetch's
 * own checks; every other host takes the ordinary path, so
 * `private.localtest.me` (127.0.0.1) is still refused. Started without it, the
 * dev server cannot reach the publisher, and every check here fails under
 * --require-live (the gate) or skips loudly.
 *
 *   PROBE_MANIFEST_ORIGIN=http://127.0.0.1:54390 npm run dev
 */

export const FIXTURE_ORIGIN = process.env.PROBE_MANIFEST_ORIGIN ?? 'http://127.0.0.1:54390';
const PREFIX = 'oauth-probe-';
const SLUGS = { O: `${PREFIX}o`, Q: `${PREFIX}q` };
const HOST = 'notifier.apps.localtest.me';
const APP_ID = 'me.localtest.apps.notifier.hearing-notifier';
const MANIFEST_URL = `https://${HOST}/lumilex.json`;
const REDIRECT = `https://${HOST}/oauth/callback`;
const MISMATCH_URL = 'https://other.apps.localtest.me/lumilex.json';
const PRIVATE_URL = 'https://private.localtest.me/lumilex.json';
/** The example notifier (examples/notifier), served from the fixture as it would serve itself. */
const NOTIFIER_ORIGIN = 'https://chat.apps.localtest.me';
const NOTIFIER_HOST = new URL(NOTIFIER_ORIGIN).hostname;
const NOTIFIER_ID = `${NOTIFIER_HOST.split('.').reverse().join('.')}.hearing-notifier`;
const NOTIFIER_SCOPES = ['calendar:read', 'deliverables:read', 'matters:read', 'webhooks:manage'];
const PW = 'OAuth-' + Math.random().toString(36).slice(2) + 'A1!';

const PERSONAS = {
  partner: { firm: 'O', role: 'partner' },
  admin: { firm: 'O', role: 'admin' },
  lawyer: { firm: 'O', role: 'lawyer' },
  superUser: { firm: 'O', role: 'super_user' },
  liaison: { firm: 'O', role: 'liaison_officer' },
  otherPartner: { firm: 'Q', role: 'partner' },
} as const;
type Persona = keyof typeof PERSONAS;
const email = (k: Persona) => `${PREFIX}${k.toLowerCase()}@lumilex.test`;

export const OAUTH_CHECKS = [
  'probe mode: the dev server reads manifests from the fixture publisher',
  'a manifest address resolving to a private address is refused for that reason, and nothing is fetched',
  'the manifest validator refuses a private address for that reason too',
  'a manifest whose id does not match its host is refused',
  'an unlisted redirect shows the error page and redirects nowhere',
  'a redirect differing by a trailing slash shows the error page and redirects nowhere',
  'plain PKCE is refused on the page',
  'an admin’s authorize is a request: it mints no code',
  'the authorize page cannot be framed and sends no referrer',
  'super_user cannot approve the request: 403',
  'a firm-B partner posting firm A’s consent changes nothing in firm A',
  'a firm-B partner cannot approve firm A’s request: 404, and it stays pending',
  'control: a partner approves the request: 200, and the app has an account of its own',
  'the Apps page and the app’s own page list it, from its host, with the firm’s copy of its icon',
  'after approval a restarted authorize is a connect, and the code goes to the app with its state and the issuer',
  'a wrong code_verifier is invalid_grant',
  'an assertion with alg none is invalid_client',
  'an assertion signed HS256 with the public key is invalid_client',
  'an assertion with an unknown kid is invalid_client',
  'an assertion for another audience is invalid_client',
  'an expired assertion is invalid_client',
  'control: the code exchanges for an access and a refresh token, no-store',
  'a replayed assertion is invalid_client',
  'the same code twice is invalid_grant, and the tokens it gave are revoked',
  'the same code twice at once: one exchange wins, and its tokens are revoked all the same',
  'an access token works on /api/v1/me as the app’s own account',
  'an access token on a route outside /api/v1 is refused',
  'a refresh rotates: the new pair works and the old refresh token is spent',
  'a spent refresh token used again revokes the whole family',
  'the revocation endpoint answers 200 for a token it never issued',
  'control: revoking a refresh token through the endpoint ends it',
  'the per-installation limit is spent only by the authenticated client: calls without the app\'s key are invalid_client and leave RateLimit-Remaining where it was',
  'the per-installation limit is one budget across processes: spent elsewhere to two short, four calls from two clients at once get two answers and two 429s with Retry-After and RateLimit-*',
  'a widened manifest waits for re-consent: the old scope works, the new one is scope_not_granted with its consent_url',
  'the app reads as asking for more, and app.reconsent_required is queued for that installation alone',
  'going back to the approved manifest withdraws the waiting one',
  'super_user and admin cannot approve the waiting manifest, and it stays waiting',
  'control: a partner approves it: the grant widens, nothing waits, and a new token reads the new scope',
  'a narrower manifest applies at once: the grant and a live token lose the scope',
  'rotated keys are taken: the new key authenticates and the old one is invalid_client',
  'a lawyer connects it for themselves: a delegate that sees exactly their matters',
  'a liaison officer cannot connect it for themselves: refused on the page, no code',
  'the lawyer deactivated, their delegate sees nothing',
  'the lawyer revokes their own grant: its token stops at once',
  'after uninstall the app’s access token gets 401 and its refresh token invalid_grant',
  'the notifier installs end to end with its own client: consent, code, exchange, a call, its endpoint, a refresh',
  'removing the notifier sends its endpoint app.uninstalled once, signed with its secret',
  'no OAuth response carries a session JWT',
] as const;

type Rec = (name: string, pass: boolean, detail: string) => void;

// ── The fixture publisher ─────────────────────────────────────────

function png64(): string {
  const b = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
  b.writeUInt32BE(13, 8);
  b.write('IHDR', 12, 'ascii');
  b.writeUInt32BE(64, 16);
  b.writeUInt32BE(64, 20);
  return b.toString('base64');
}

function manifest(x: string, scopes: string[]): Record<string, unknown> {
  return {
    manifestVersion: 1,
    id: APP_ID,
    version: '1.0.0',
    name: 'OAuth probe notifier',
    publisher: { name: 'Probe Publisher', url: `https://${HOST}`, email: 'probe@lumilex.test' },
    description: 'A fixture app for the OAuth probe.',
    homepage: `https://${HOST}`,
    privacyPolicy: `https://${HOST}/privacy`,
    support: `https://${HOST}/support`,
    icon: { png_base64: png64() },
    redirectUris: [REDIRECT],
    jwks: { keys: [{ kty: 'OKP', crv: 'Ed25519', x, kid: 'probe-1' }] },
    principal: 'both',
    serviceRole: 'admin',
    scopes: scopes.map((scope) => ({ scope, why: `The probe reads ${scope}.` })),
    disclosures: [{ id: 'probe', to: 'Nowhere', what: 'Nothing leaves the test machine.', purpose: 'A probe.', retention: 'None.', location: 'This machine' }],
  };
}

interface Posted { path: string; headers: http.IncomingHttpHeaders; body: string }
interface Publisher { hits: string[]; posts: Posted[]; serve: Map<string, unknown>; close: () => Promise<void> }

async function startPublisher(): Promise<Publisher> {
  const origin = new URL(FIXTURE_ORIGIN);
  const serve = new Map<string, unknown>();
  const hits: string[] = [];
  const posts: Posted[] = [];
  const server = http.createServer((req, res) => {
    hits.push(req.url ?? '');
    if (req.method === 'POST') {
      // A webhook the dev server sent to a fixture host.
      let body = '';
      req.on('data', (c: Buffer) => { body += c.toString('utf8'); });
      req.on('end', () => { posts.push({ path: req.url ?? '', headers: req.headers, body }); res.writeHead(204); res.end(); });
      return;
    }
    const body = serve.get(req.url ?? '');
    if (body === undefined) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(body));
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(Number(origin.port || 80), origin.hostname, () => resolve());
  });
  void (server.address() as AddressInfo);
  return { hits, posts, serve, close: () => new Promise((r) => server.close(() => r())) };
}

// ── Fixtures ──────────────────────────────────────────────────────

const firm: Record<'O' | 'Q', string> = { O: '', Q: '' };
const people: Partial<Record<Persona, string>> = {};
const matters = { mine: '', other: '' };

async function ensureAuthUser(service: SupabaseClient, address: string): Promise<string> {
  const { data, error } = await service.auth.admin.createUser({ email: address, password: PW, email_confirm: true });
  if (!error) return data.user.id;
  const { data: list } = await service.auth.admin.listUsers({ perPage: 1000 });
  const found = list?.users.find((u) => u.email === address);
  if (!found) throw new Error(`auth user create failed for ${address}: ${error.message}`);
  await service.auth.admin.updateUserById(found.id, { password: PW });
  return found.id;
}

async function insert(service: SupabaseClient, table: string, row: Record<string, unknown>): Promise<void> {
  const { error } = await service.from(table).insert(row);
  if (error) throw new Error(`fixture insert into ${table} failed: ${error.message}`);
}

export async function teardownOauth(service: SupabaseClient): Promise<void> {
  const { data: firms } = await service.from('firms').select('id').in('slug', Object.values(SLUGS));
  const ids = (firms ?? []).map((f) => f.id as string);
  await removeServiceAccountsForProbe(service, ids);
  if (ids.length > 0) {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      for (const table of ['notifications', 'audit_log', 'chat_channels', 'team', 'firm_integrations', 'tasks', 'matters', 'clients']) {
        await service.from(table).delete().in('firm_id', ids);
      }
      const { error } = await service.from('firms').delete().in('id', ids);
      if (!error) break;
      if (attempt === 4) throw new Error(`teardown of firms failed: ${error.message}`);
      await new Promise((r) => setTimeout(r, 1000));
    }
    await service.storage.from('files').remove(ids.flatMap((id) => [`${id}/apps/${APP_ID}/icon.png`, `${id}/apps/${NOTIFIER_ID}/icon.png`]));
  }
  const { data: list } = await service.auth.admin.listUsers({ perPage: 1000 });
  for (const u of list?.users ?? []) {
    if (u.email?.startsWith(PREFIX) && u.email.endsWith('@lumilex.test')) await service.auth.admin.deleteUser(u.id);
  }
}

async function provision(service: SupabaseClient): Promise<void> {
  for (const which of ['O', 'Q'] as const) {
    const { data, error } = await service.from('firms').insert({
      slug: SLUGS[which], name: `OAuth Probe Firm ${which}`, short_name: `OP${which}`,
      settings: { features: { connected_apps: true } },
    }).select('id').single();
    if (error) throw new Error(`firm insert failed: ${error.message}`);
    firm[which] = data.id as string;
    await insert(service, 'firm_integrations', { firm_id: firm[which], feature: 'connected_apps', enabled: false, config: {} });
    await installForProbe(service, firm[which], 'connected_apps', 'oauth-probe');
  }
  for (const [key, p] of Object.entries(PERSONAS) as [Persona, (typeof PERSONAS)[Persona]][]) {
    const personId = mintId('user');
    await insert(service, 'team', {
      notion_id: personId, person_id: personId, name: `OAuth Probe ${key}`, email: email(key), role: p.role, active: true,
      auth_user_id: await ensureAuthUser(service, email(key)), firm_id: firm[p.firm],
    });
    people[key] = personId;
  }
  const clientId = mintId('client');
  await insert(service, 'clients', { notion_id: clientId, name: 'OAuth Probe Client', firm_id: firm.O });
  matters.mine = mintId('matter');
  matters.other = mintId('matter');
  await insert(service, 'matters', {
    notion_id: matters.mine, name: 'OAuth Probe Lawyer Matter', client_id: clientId, client_name: 'OAuth Probe Client',
    team_person_ids: [people.lawyer], firm_id: firm.O,
  });
  await insert(service, 'matters', {
    notion_id: matters.other, name: 'OAuth Probe Other Matter', client_id: clientId, client_name: 'OAuth Probe Client',
    team_person_ids: [], firm_id: firm.O,
  });
}

// ── HTTP ──────────────────────────────────────────────────────────

interface Reply { status: number; text: string; json: Record<string, unknown> | null; location: string | null; headers: Headers }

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

export async function runOauthProbe(opts: {
  baseUrl: string;
  supabaseUrl: string;
  anonKey: string;
  service: SupabaseClient;
  record: Rec;
  fail: (name: string, why: string) => void;
}): Promise<void> {
  const { baseUrl, service, record } = opts;
  const seen: string[] = [];
  const reply = async (res: Response): Promise<Reply> => {
    const text = await res.text();
    seen.push(text, ...[...res.headers.entries()].map(([k, v]) => `${k}: ${v}`));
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
  const view = (r: Reply) => /data-oauth-view="([a-z]+)"/.exec(r.text)?.[1] ?? null;
  const oauthError = (r: Reply) => /data-oauth-error="([a-z0-9_]+)"/.exec(r.text)?.[1] ?? null;
  const hashes = (r: Reply) => ({
    consent: /data-consent-hash="([^"]*)"/.exec(r.text)?.[1] ?? '',
    sha: /data-manifest-sha256="([^"]*)"/.exec(r.text)?.[1] ?? '',
  });

  console.log('── connected apps: provisioning firms O and Q ──');
  await teardownOauth(service);
  await provision(service);

  let publisher: Publisher;
  try {
    publisher = await startPublisher();
  } catch (err) {
    for (const name of OAUTH_CHECKS) opts.fail(name, `the fixture publisher could not listen on ${FIXTURE_ORIGIN}: ${(err as Error).message}`);
    await teardownOauth(service);
    return;
  }

  try {
    const keys = generateKeyPairSync('ed25519');
    const x = (keys.publicKey.export({ format: 'jwk' }) as { x: string }).x;
    publisher.serve.set(`/${HOST}/lumilex.json`, manifest(x, ['matters:read', 'tasks:read']));
    publisher.serve.set('/other.apps.localtest.me/lumilex.json', { ...manifest(x, ['tasks:read']), redirectUris: ['https://other.apps.localtest.me/cb'] });

    const c = Object.fromEntries(await Promise.all(
      (Object.keys(PERSONAS) as Persona[]).map(async (k) => [k, await cookieFor(opts.supabaseUrl, opts.anonKey, email(k))]),
    )) as Record<Persona, string>;
    let i = 0;
    const next = () => OAUTH_CHECKS[i++];

    // 1. Probe mode.
    const probeMode = await json('POST', '/api/apps/manifest/check', c.partner, { url: MANIFEST_URL });
    const on = probeMode.json?.ok === true && publisher.hits.length > 0;
    record(next(), on, `${show(probeMode)}; publisher hits ${publisher.hits.length}`);
    if (!on) {
      for (const name of OAUTH_CHECKS.slice(1)) opts.fail(name, `the dev server is not in probe mode: start it with PROBE_MANIFEST_ORIGIN=${FIXTURE_ORIGIN}`);
      return;
    }

    const verifier = () => randomBytes(32).toString('base64url');
    const query = (over: Record<string, string> = {}, v = verifier()) => ({
      q: new URLSearchParams({
        response_type: 'code', client_id: APP_ID, manifest_url: MANIFEST_URL, redirect_uri: REDIRECT,
        scope: 'matters:read tasks:read', state: `st-${randomUUID()}`, code_challenge: s256Challenge(v),
        code_challenge_method: 'S256', grant: 'install', ...over,
      }).toString(),
      verifier: v,
    });

    // 2–6. Refusals that never leave the page.
    const hitsBefore = publisher.hits.length;
    const priv = await get(`/oauth/authorize?${query({ manifest_url: PRIVATE_URL }).q}`, c.partner);
    // The reason, not just the error: a closed port would be manifest_unreachable too.
    record(next(), priv.status === 200 && oauthError(priv) === 'manifest_unreachable' && /resolves to a private address/.test(priv.text)
      && !priv.location && publisher.hits.length === hitsBefore,
      `${oauthError(priv)}; ${show(priv)}`);
    const privCheck = await json('POST', '/api/apps/manifest/check', c.partner, { url: PRIVATE_URL });
    const privDetail = ((privCheck.json?.problems as { detail: string }[] | undefined) ?? [])[0]?.detail ?? '';
    record(next(), privCheck.status === 200 && privCheck.json?.ok === false && /private address/.test(privDetail) && publisher.hits.length === hitsBefore,
      show(privCheck));
    const mismatch = await get(`/oauth/authorize?${query({ manifest_url: MISMATCH_URL }).q}`, c.partner);
    record(next(), oauthError(mismatch) === 'manifest_invalid' && !mismatch.location, `${oauthError(mismatch)}`);
    const unlisted = await get(`/oauth/authorize?${query({ redirect_uri: 'https://evil.example.com/cb' }).q}`, c.partner);
    record(next(), oauthError(unlisted) === 'redirect_uri_mismatch' && !unlisted.location && !/href="https:\/\/evil\.example\.com/.test(unlisted.text),
      `${oauthError(unlisted)}; ${show(unlisted)}`);
    const slash = await get(`/oauth/authorize?${query({ redirect_uri: `${REDIRECT}/` }).q}`, c.partner);
    record(next(), oauthError(slash) === 'redirect_uri_mismatch' && !slash.location, `${oauthError(slash)}`);
    const plain = await get(`/oauth/authorize?${query({ code_challenge_method: 'plain' }).q}`, c.partner);
    record(next(), oauthError(plain) === 'pkce_s256_required' && !plain.location, `${oauthError(plain)}`);

    // 7. An admin asks.
    const asAdmin = query();
    const adminPage = await get(`/oauth/authorize?${asAdmin.q}`, c.admin);
    const ah = hashes(adminPage);
    const adminPost = await form('/api/oauth/authorize', {
      query: asAdmin.q, decision: 'allow', agree: 'on', consent_hash: ah.consent, manifest_sha256: ah.sha,
    }, c.admin);
    const { data: request } = await service.from('app_install_requests').select('id, status, manifest_url').eq('firm_id', firm.O).eq('app_id', APP_ID).maybeSingle();
    const { count: codesAfterRequest } = await service.from('api_tokens').select('id', { count: 'exact', head: true }).eq('firm_id', firm.O);
    record(next(), view(adminPage) === 'request' && adminPost.status === 303 && (adminPost.location ?? '').includes('/oauth/authorize/result')
      && request?.status === 'pending' && request.manifest_url === MANIFEST_URL && codesAfterRequest === 0,
      `view ${view(adminPage)}; ${show(adminPost)}; request ${JSON.stringify(request)}; tokens ${codesAfterRequest}`);
    const framing = (r: Reply) => ({
      csp: r.headers.get('content-security-policy') ?? '', xfo: r.headers.get('x-frame-options'), referrer: r.headers.get('referrer-policy'),
    });
    const f = framing(adminPage);
    record(next(), f.csp.includes("frame-ancestors 'none'") && f.xfo === 'DENY' && f.referrer === 'no-referrer', JSON.stringify(f));

    const consent = await json('GET', `/api/apps/${APP_ID}/consent`, c.partner);
    const hash = (consent.json?.consentHash as string) ?? '';
    const suApprove = await json('POST', `/api/apps/requests/${request?.id}/approve`, c.superUser, { consentHash: hash });
    record(next(), suApprove.status === 403, show(suApprove));

    // 9. Firm Q's partner, in a firm that has Connected apps too, posts firm
    // O's consent and tries O's request. Whatever it does in Q, O is untouched.
    const crossQ = await form('/api/oauth/authorize', {
      query: asAdmin.q, decision: 'allow', agree: 'on', consent_hash: ah.consent, manifest_sha256: ah.sha,
    }, c.otherPartner);
    const { count: installsO } = await service.from('app_installations').select('id', { count: 'exact', head: true })
      .eq('firm_id', firm.O).eq('app_id', APP_ID).neq('status', 'removed');
    const { data: stillPending } = await service.from('app_install_requests').select('status').eq('id', request?.id ?? '').maybeSingle();
    record(next(), crossQ.status === 303 && installsO === 0 && stillPending?.status === 'pending',
      `${show(crossQ)}; firm O installations ${installsO}; request ${stillPending?.status}`);
    const qApprove = await json('POST', `/api/apps/requests/${request?.id}/approve`, c.otherPartner, { consentHash: hash });
    const { data: afterQ } = await service.from('app_install_requests').select('status').eq('id', request?.id ?? '').maybeSingle();
    const { count: installsO2 } = await service.from('app_installations').select('id', { count: 'exact', head: true })
      .eq('firm_id', firm.O).eq('app_id', APP_ID).neq('status', 'removed');
    record(next(), qApprove.status === 404 && afterQ?.status === 'pending' && installsO2 === 0,
      `${show(qApprove)}; request ${afterQ?.status}; firm O installations ${installsO2}`);

    // 10. The partner approves.
    const approve = await json('POST', `/api/apps/requests/${request?.id}/approve`, c.partner, { consentHash: hash });
    const { data: inst } = await service.from('app_installations')
      .select('id, status, service_account_id, granted_scopes, client_jwks').eq('firm_id', firm.O).eq('app_id', APP_ID).neq('status', 'removed').maybeSingle();
    record(next(), approve.status === 200 && inst?.status === 'active' && !!inst.service_account_id
      && JSON.stringify(inst.granted_scopes) === JSON.stringify(['matters:read', 'tasks:read']),
      `${show(approve)}; ${JSON.stringify(inst)}`);

    const appsPage = await get('/dashboard/apps', c.partner);
    const appPage = await get(`/dashboard/apps/${APP_ID}`, c.partner);
    const hub = await get('/dashboard/apps/connected-apps', c.lawyer);
    record(next(), appsPage.status === 200 && appsPage.text.includes('OAuth probe notifier') && /object\/sign\/files\/[^"]*icon\.png/.test(appsPage.text)
      && appPage.status === 200 && appPage.text.includes(HOST) && hub.status === 200 && hub.text.includes('OAuth probe notifier'),
      `apps ${appsPage.status}; app ${appPage.status}; hub ${hub.status}`);

    // 11. Restarted: connect.
    const connectCode = async (cookie: string, over: Record<string, string> = {}) => {
      const r = query(over);
      const page = await get(`/oauth/authorize?${r.q}`, cookie);
      const h = hashes(page);
      const post = await form('/api/oauth/authorize', {
        query: r.q, decision: 'allow', agree: 'on', ...(h.consent ? { consent_hash: h.consent } : {}),
      }, cookie);
      const loc = post.location ? new URL(post.location) : null;
      return { page, post, loc, verifier: r.verifier, state: new URLSearchParams(r.q).get('state'), code: loc?.searchParams.get('code') ?? '' };
    };
    const first = await connectCode(c.partner);
    record(next(), view(first.page) === 'connect' && first.post.status === 303 && first.loc?.origin === `https://${HOST}`
      && first.loc.pathname === '/oauth/callback' && first.loc.searchParams.get('state') === first.state
      && first.loc.searchParams.get('iss') === new URL(baseUrl).origin && /^lmx_code_/.test(first.code),
      `view ${view(first.page)}; ${show(first.post)}`);

    // 12–19. The token endpoint.
    const aud = `${baseUrl}/api/oauth/token`;
    const now = () => Math.floor(Date.now() / 1000);
    // The key the app signs with now; the key-rotation check moves it on.
    const signer: { key: KeyObject; kid: string } = { key: keys.privateKey, kid: 'probe-1' };
    const assertion = (over: Record<string, unknown> = {}, key: KeyObject = signer.key, kid = signer.kid) =>
      signCompactJws({ iss: APP_ID, sub: APP_ID, aud, iat: now(), exp: now() + 120, jti: randomUUID(), ...over }, key, kid);
    const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64url');
    const token = (body: Record<string, string>) => form('/api/oauth/token', body);
    const exchange = (code: string, v: string, client: string) => token({
      grant_type: 'authorization_code', code, redirect_uri: REDIRECT, code_verifier: v,
      client_assertion_type: 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer', client_assertion: client,
    });

    const wrongVerifier = await exchange(first.code, verifier(), assertion());
    record(next(), wrongVerifier.status === 400 && wrongVerifier.json?.error === 'invalid_grant', show(wrongVerifier));

    const claims = { iss: APP_ID, sub: APP_ID, aud, iat: now(), exp: now() + 120, jti: randomUUID() };
    const none = `${b64({ alg: 'none', kid: 'probe-1' })}.${b64(claims)}.`;
    const hsHead = b64({ alg: 'HS256', kid: 'probe-1' });
    const hsBody = b64(claims);
    const hs = `${hsHead}.${hsBody}.${createHmac('sha256', x).update(`${hsHead}.${hsBody}`).digest('base64url')}`;
    for (const bad of [
      none,
      hs,
      assertion({}, keys.privateKey, 'probe-9'),
      assertion({ aud: 'https://elsewhere.example.com/token' }),
      assertion({ iat: now() - 600, exp: now() - 300 }),
    ]) {
      const r = await exchange(first.code, first.verifier, bad);
      record(next(), r.status === 401 && r.json?.error === 'invalid_client', show(r));
    }

    const goodAssertion = assertion();
    const tokens = await exchange(first.code, first.verifier, goodAssertion);
    const t1 = tokens.json as { access_token?: string; refresh_token?: string; scope?: string; installation?: { id: string } } | null;
    record(next(), tokens.status === 200 && /^lmx_at_/.test(t1?.access_token ?? '') && /^lmx_rt_/.test(t1?.refresh_token ?? '')
      && tokens.headers.get('cache-control') === 'no-store' && t1?.installation?.id === inst?.id,
      show(tokens));

    const second = await connectCode(c.partner);
    const replay = await exchange(second.code, second.verifier, goodAssertion);
    record(next(), replay.status === 401 && replay.json?.error === 'invalid_client', show(replay));

    const reuse = await exchange(first.code, first.verifier, assertion());
    const afterReuse = await json('GET', '/api/v1/me', '', undefined, t1?.access_token);
    record(next(), reuse.status === 400 && reuse.json?.error === 'invalid_grant' && afterReuse.status === 401,
      `reuse ${show(reuse)}; first access token now ${show(afterReuse)}`);

    // Two exchanges of one code at the same moment: whichever wins, the loser
    // revokes the family, the winner's new pair included.
    const raced = await connectCode(c.partner);
    const both = await Promise.all([0, 1].map(() => exchange(raced.code, raced.verifier, assertion())));
    const winner = both.find((r) => r.status === 200);
    const loser = both.find((r) => r.status !== 200);
    const winnerAccess = await json('GET', '/api/v1/me', '', undefined, (winner?.json?.access_token as string | undefined) ?? 'lmx_at_none');
    record(next(), !!winner && loser?.json?.error === 'invalid_grant' && winnerAccess.status === 401,
      `${both.map(show).join(' | ')}; winner's access token ${winnerAccess.status}`);

    // 20–21. Using it.
    const t2r = await exchange(second.code, second.verifier, assertion());
    const t2 = t2r.json as { access_token: string; refresh_token: string };
    const me = await json('GET', '/api/v1/me', '', undefined, t2.access_token);
    record(next(), me.status === 200 && JSON.stringify(me.json).includes(inst?.service_account_id ?? '~'), show(me));
    const outside = await json('GET', '/api/matters', '', undefined, t2.access_token);
    record(next(), outside.status === 401 || (outside.status >= 300 && outside.status < 400), show(outside));

    // 22–23. Refresh.
    const refresh = (rt: string) => token({
      grant_type: 'refresh_token', refresh_token: rt,
      client_assertion_type: 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer', client_assertion: assertion(),
    });
    const r1 = await refresh(t2.refresh_token);
    const t3 = r1.json as { access_token: string; refresh_token: string };
    const t3me = await json('GET', '/api/v1/me', '', undefined, t3?.access_token);
    const { data: spent } = await service.from('api_tokens').select('used_at').eq('token_prefix', t2.refresh_token.slice(0, 16)).maybeSingle();
    record(next(), r1.status === 200 && t3me.status === 200 && !!spent?.used_at, `${show(r1)}; ${show(t3me)}`);
    const again = await refresh(t2.refresh_token);
    const t3after = await json('GET', '/api/v1/me', '', undefined, t3.access_token);
    const t3refresh = await refresh(t3.refresh_token);
    record(next(), again.json?.error === 'invalid_grant' && t3after.status === 401 && t3refresh.json?.error === 'invalid_grant',
      `again ${show(again)}; newer access ${t3after.status}; newer refresh ${show(t3refresh)}`);

    // 24–25. Revocation.
    const revokeUnknown = await form('/api/oauth/revoke', { token: 'lmx_rt_nothing', client_assertion: assertion(), client_assertion_type: 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer' });
    record(next(), revokeUnknown.status === 200, show(revokeUnknown));
    const third = await connectCode(c.partner);
    const t4 = (await exchange(third.code, third.verifier, assertion())).json as { access_token: string; refresh_token: string };
    const revoked = await form('/api/oauth/revoke', {
      token: t4.refresh_token, client_assertion: assertion(), client_assertion_type: 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer',
    });
    const t4after = await json('GET', '/api/v1/me', '', undefined, t4.access_token);
    record(next(), revoked.status === 200 && t4after.status === 401, `${show(revoked)}; access after ${t4after.status}`);

    // The per-installation limit lives in the firm's ledger, not in the
    // server's memory, and only the client itself spends it. Every call here
    // names the refresh token just revoked: a correctly signed assertion gets
    // through to invalid_grant (spending one), and one for the wrong audience
    // is invalid_client and must spend nothing — a leaked code or token
    // without the app's key cannot hold the app at 429. Then the probe, a
    // process of its own, spends the budget down to two through
    // consume_rate_limit as another instance would, and two clients race four
    // calls at it.
    {
      const bucket = `oauth-token:client:${inst?.id ?? ''}`;
      const second = new Date().getUTCSeconds();
      if (second > 45) await new Promise((r) => setTimeout(r, (61 - second) * 1000));
      const call = (over: Record<string, unknown> = {}) => token({
        grant_type: 'refresh_token', refresh_token: t4.refresh_token,
        client_assertion_type: 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer',
        client_assertion: assertion(over),
      });
      const control = await call();
      const limit = Number(control.headers.get('ratelimit-limit'));
      const left = Number(control.headers.get('ratelimit-remaining'));
      const unauthenticated = await Promise.all([0, 1].map(() => call({ aud: 'https://elsewhere.example.com/token' })));
      const afterUnauth = await call();
      const leftAfter = Number(afterUnauth.headers.get('ratelimit-remaining'));
      record(next(), control.status === 400 && control.json?.error === 'invalid_grant' && limit > 4 && left > 4
        && unauthenticated.every((r) => r.status === 401 && r.json?.error === 'invalid_client' && r.headers.get('ratelimit-remaining') === null)
        && afterUnauth.status === 400 && leftAfter === left - 1,
        `control ${show(control)} (limit ${limit}, left ${left}); without the key ${unauthenticated.map((r) => r.status).join(', ')}; `
        + `left after ${leftAfter}`);
      let remaining = leftAfter;
      for (let tries = 0; remaining > 2 && tries < limit * 2; tries += 1) {
        const { data, error } = await service.rpc('consume_rate_limit', { p_firm_id: firm.O, p_bucket: bucket, p_limit: limit, p_window_seconds: 60 });
        const row = (Array.isArray(data) ? data[0] : data) as { remaining?: number } | null;
        if (!error && typeof row?.remaining === 'number') remaining = row.remaining;
      }
      const spentElsewhere = remaining === 2;
      const raced = await Promise.all([0, 1].map(() => Promise.all([call(), call()])));
      const all = raced.flat();
      const through = all.filter((r) => r.status === 400 && r.json?.error === 'invalid_grant');
      const refused = all.filter((r) => r.status === 429 && r.json?.error === 'rate_limited');
      const headed = refused.every((r) => Number(r.headers.get('retry-after')) >= 1
        && r.headers.get('ratelimit-limit') === String(limit) && r.headers.get('ratelimit-remaining') === '0'
        && Number(r.headers.get('ratelimit-reset')) >= 1);
      await service.from('rate_limit_ledger').delete().eq('firm_id', firm.O).eq('bucket', bucket);
      record(next(), limit > 2 && spentElsewhere
        && through.length === 2 && refused.length === 2 && headed,
        `left after the other process ${remaining}; `
        + `${all.map((r) => `${r.status} retry-after ${r.headers.get('retry-after') ?? '-'}`).join(' | ')}`);
    }

    // 26. A wider manifest.
    const fourth = await connectCode(c.partner);
    const t5 = (await exchange(fourth.code, fourth.verifier, assertion())).json as { access_token: string; refresh_token: string };
    const runCron = () => json('GET', '/api/cron/app-manifests', '', undefined, process.env.CRON_SECRET);
    const install = async () => (await service.from('app_installations')
      .select('granted_scopes, pending_manifest_sha256, manifest_sha256, client_jwks').eq('id', inst?.id ?? '').maybeSingle()).data as
      { granted_scopes: string[]; pending_manifest_sha256: string | null; manifest_sha256: string; client_jwks: unknown } | null;
    const wider = { ...manifest(x, ['matters:read', 'tasks:read', 'calendar:read']), version: '1.1.0' };
    publisher.serve.set(`/${HOST}/lumilex.json`, wider);
    const cron = await runCron();
    const pending = await install();
    const oldScope = await json('GET', '/api/v1/matters', '', undefined, t5.access_token);
    const newScope = await json('GET', '/api/v1/calendar-items?from=2026-01-01&to=2026-01-31', '', undefined, t5.access_token);
    record(next(), cron.status === 200 && !!pending?.pending_manifest_sha256 && !pending.granted_scopes.includes('calendar:read')
      && oldScope.status === 200 && newScope.status === 403 && newScope.json?.code === 'scope_not_granted'
      && String(newScope.json?.consent_url ?? '').endsWith(`/dashboard/apps/${APP_ID}`),
      `cron ${cron.status}; ${JSON.stringify(pending)}; old ${oldScope.status}; new ${show(newScope)}`);

    const asking = await get(`/dashboard/apps/${APP_ID}`, c.partner);
    const { data: lifecycle } = await service.from('app_events').select('id, installation_id')
      .eq('firm_id', firm.O).eq('type', 'app.reconsent_required');
    const lifecycleRows = (lifecycle ?? []) as { id: number; installation_id: string }[];
    record(next(), asking.status === 200 && asking.text.includes('Asks for more')
      && lifecycleRows.length === 1 && lifecycleRows[0].installation_id === inst?.id,
      `page ${asking.status} ${asking.text.includes('Asks for more')}; events ${JSON.stringify(lifecycleRows)}`);

    publisher.serve.set(`/${HOST}/lumilex.json`, manifest(x, ['matters:read', 'tasks:read']));
    await runCron();
    const withdrawn = await install();
    record(next(), withdrawn?.pending_manifest_sha256 === null && !withdrawn.granted_scopes.includes('calendar:read'), JSON.stringify(withdrawn));

    publisher.serve.set(`/${HOST}/lumilex.json`, wider);
    await runCron();
    const waiting = await install();
    const reconsentHash = ((await json('GET', `/api/apps/${APP_ID}/consent`, c.partner)).json?.consentHash as string) ?? '';
    const suAgain = await json('POST', `/api/apps/${APP_ID}/reconsent`, c.superUser, { consentHash: reconsentHash });
    const adminAgain = await json('POST', `/api/apps/${APP_ID}/reconsent`, c.admin, { consentHash: reconsentHash });
    const stillWaiting = await install();
    record(next(), !!waiting?.pending_manifest_sha256 && suAgain.status === 403 && adminAgain.status === 403
      && stillWaiting?.pending_manifest_sha256 === waiting.pending_manifest_sha256 && !stillWaiting.granted_scopes.includes('calendar:read'),
      `super_user ${show(suAgain)}; admin ${show(adminAgain)}; ${JSON.stringify(stillWaiting)}`);
    const approveAgain = await json('POST', `/api/apps/${APP_ID}/reconsent`, c.partner, { consentHash: reconsentHash });
    const approved = await install();
    const fifth = await connectCode(c.partner, { scope: 'matters:read tasks:read calendar:read' });
    const t6 = (await exchange(fifth.code, fifth.verifier, assertion())).json as { access_token: string; refresh_token: string };
    const calendar = await json('GET', '/api/v1/calendar-items?from=2026-01-01&to=2026-01-31', '', undefined, t6?.access_token);
    record(next(), approveAgain.status === 200 && approved?.pending_manifest_sha256 === null && approved.granted_scopes.includes('calendar:read')
      && calendar.status === 200,
      `${show(approveAgain)}; ${JSON.stringify(approved)}; calendar ${show(calendar)}`);

    // Asking for less: tasks:read goes.
    publisher.serve.set(`/${HOST}/lumilex.json`, { ...manifest(x, ['matters:read', 'calendar:read']), version: '1.2.0' });
    await runCron();
    const narrowed = await install();
    const tasksNow = await json('GET', '/api/v1/tasks', '', undefined, t6?.access_token);
    record(next(), !!narrowed && !narrowed.granted_scopes.includes('tasks:read') && narrowed.granted_scopes.includes('calendar:read')
      && tasksNow.status === 403,
      `${JSON.stringify(narrowed?.granted_scopes)}; tasks ${show(tasksNow)}`);

    // New keys only.
    const keys2 = generateKeyPairSync('ed25519');
    const x2 = (keys2.publicKey.export({ format: 'jwk' }) as { x: string }).x;
    const rotated: Record<string, unknown> = { ...manifest(x2, ['matters:read', 'calendar:read']), version: '1.2.0' };
    (rotated.jwks as { keys: { kid: string }[] }).keys[0].kid = 'probe-2';
    publisher.serve.set(`/${HOST}/lumilex.json`, rotated);
    await runCron();
    const afterRotation = await install();
    const sixth = await connectCode(c.partner, { scope: 'matters:read calendar:read' });
    const oldKey = await exchange(sixth.code, sixth.verifier, assertion({}, keys.privateKey, 'probe-1'));
    signer.key = keys2.privateKey;
    signer.kid = 'probe-2';
    const newKey = await exchange(sixth.code, sixth.verifier, assertion());
    record(next(), JSON.stringify(afterRotation?.client_jwks).includes('probe-2') && oldKey.status === 401 && oldKey.json?.error === 'invalid_client'
      && newKey.status === 200,
      `jwks ${JSON.stringify(afterRotation?.client_jwks)}; old key ${show(oldKey)}; new key ${show(newKey)}`);

    // 27–29. A person's own grant.
    const mine = await connectCode(c.lawyer, { grant: 'user', scope: 'matters:read' });
    const dl = (await exchange(mine.code, mine.verifier, assertion())).json as { access_token: string } | null;
    const listed = await json('GET', '/api/v1/matters', '', undefined, dl?.access_token);
    const ids = ((listed.json?.data as { id: string }[] | undefined) ?? []).map((m) => m.id);
    const serviceView = await json('GET', '/api/v1/matters', '', undefined, t5.access_token);
    const serviceIds = ((serviceView.json?.data as { id: string }[] | undefined) ?? []).map((m) => m.id);
    record(next(), view(mine.page) === 'delegate' && listed.status === 200 && ids.length === 1 && ids[0] === matters.mine
      && serviceIds.includes(matters.other),
      `view ${view(mine.page)}; delegate sees ${JSON.stringify(ids)}; the app's own account sees ${JSON.stringify(serviceIds)}`);
    const liaisonTry = await connectCode(c.liaison, { grant: 'user', scope: 'matters:read' });
    const { count: liaisonDelegates } = await service.from('service_accounts').select('id', { count: 'exact', head: true })
      .eq('firm_id', firm.O).eq('kind', 'delegate').eq('acts_as_person_id', people.liaison ?? '');
    record(next(), oauthError(liaisonTry.page) === 'grant_not_for_role' && !liaisonTry.code && liaisonDelegates === 0,
      `${oauthError(liaisonTry.page)}; ${show(liaisonTry.page)}; post ${show(liaisonTry.post)}; delegates ${liaisonDelegates}`);
    await service.from('team').update({ active: false }).eq('person_id', people.lawyer ?? '');
    const gone = await json('GET', '/api/v1/matters', '', undefined, dl?.access_token);
    await service.from('team').update({ active: true }).eq('person_id', people.lawyer ?? '');
    const goneIds = (gone.json?.data as unknown[] | undefined) ?? [];
    record(next(), gone.status === 401 || (gone.status === 200 && goneIds.length === 0), show(gone));
    const own = await json('DELETE', `/api/apps/installations/${inst?.id}/my-grant`, c.lawyer);
    const afterOwn = await json('GET', '/api/v1/me', '', undefined, dl?.access_token);
    record(next(), own.status === 200 && own.json?.revoked === true && afterOwn.status === 401, `${show(own)}; then ${afterOwn.status}`);

    // 30. Uninstall.
    const removed = await json('POST', `/api/apps/${APP_ID}/uninstall`, c.partner, { confirm: true });
    const afterRemoval = await json('GET', '/api/v1/me', '', undefined, t5.access_token);
    const refreshAfter = await refresh(t5.refresh_token);
    record(next(), removed.status === 200 && afterRemoval.status === 401 && refreshAfter.json?.error === 'invalid_grant',
      `${show(removed)}; access ${afterRemoval.status}; refresh ${show(refreshAfter)}`);

    // 31–32. The example notifier, end to end, with its own client
    // (examples/notifier/src/connect.ts): the manifest it would serve, a
    // partner's install through the consent page, the code exchange, a call,
    // its own endpoint, and a refresh.
    const notifierKey = generateSigningKey('notifier-probe');
    const notifierManifest = publishedManifest(
      JSON.parse(readFileSync('examples/notifier/manifest.json', 'utf8')) as Record<string, unknown>,
      NOTIFIER_ORIGIN, notifierKey.key.publicJwk,
    );
    publisher.serve.set(`/${NOTIFIER_HOST}/lumilex.json`, notifierManifest);
    let notifierSecret = '';
    let notifierEndpoint = '';
    try {
      const discovery = await discover(baseUrl);
      const started = startAuthorization({
        discovery, manifestUrl: `${NOTIFIER_ORIGIN}/lumilex.json`, clientId: NOTIFIER_ID,
        redirectUri: `${NOTIFIER_ORIGIN}/oauth/callback`, scopes: NOTIFIER_SCOPES, grant: 'install',
      });
      const authorizeAt = new URL(started.url);
      const page = await get(`${authorizeAt.pathname}${authorizeAt.search}`, c.partner);
      const h = hashes(page);
      const post = await form('/api/oauth/authorize', {
        query: authorizeAt.search.slice(1), decision: 'allow', agree: 'on', consent_hash: h.consent, manifest_sha256: h.sha,
      }, c.partner);
      const back = post.location ? new URL(post.location) : null;
      const callback = back ? checkCallback(back.searchParams, started.pending, discovery.issuer) : null;
      if (!callback?.ok) throw new Error(`no code came back: view ${view(page)} ${oauthError(page)}; ${show(post)}; ${JSON.stringify(callback)}`);
      const store = new TokenStore(discovery, NOTIFIER_ID, notifierKey.key);
      store.set(await exchangeCode({
        discovery, clientId: NOTIFIER_ID, key: notifierKey.key, code: callback.code,
        verifier: started.pending.verifier, redirectUri: `${NOTIFIER_ORIGIN}/oauth/callback`,
      }));
      const api = notifierClient(baseUrl, () => store.accessToken());
      const meBefore = await api.get<{ app?: { id?: string } }>('/me');
      const made = await api.post<{ id: string; secret: string }>('/webhook-endpoints', {
        url: `${NOTIFIER_ORIGIN}/webhooks`, events: ['hearing.scheduled', 'hearing.rescheduled', 'deliverable.filed'],
      });
      notifierSecret = made.secret;
      notifierEndpoint = made.id;
      const firstAccess = await store.accessToken();
      await store.refresh();
      const meAfter = await api.get<Record<string, unknown>>('/me');
      record(next(), view(page) === 'install' && /^whsec_/.test(made.secret) && (await store.accessToken()) !== firstAccess
        && JSON.stringify(meBefore).includes(NOTIFIER_ID) && JSON.stringify(meAfter).includes(NOTIFIER_ID),
        `view ${view(page)}; me ${JSON.stringify(meBefore).slice(0, 160)}`);
    } catch (err) {
      record(next(), false, (err as Error).message);
    }

    const postsBefore = publisher.posts.length;
    const removedNotifier = await json('POST', `/api/apps/${NOTIFIER_ID}/uninstall`, c.partner, { confirm: true });
    const told = publisher.posts.slice(postsBefore).filter((p) => p.path === `/${NOTIFIER_HOST}/webhooks`);
    const header = (p: Posted, k: string) => (typeof p.headers[k] === 'string' ? p.headers[k] as string : null);
    const signedOk = told.length === 1 && verifyDelivery(
      { id: header(told[0], 'webhook-id'), timestamp: header(told[0], 'webhook-timestamp'), signature: header(told[0], 'webhook-signature') },
      told[0].body, [notifierSecret],
    ).ok;
    const toldType = told[0] ? (JSON.parse(told[0].body) as { type?: string }).type : null;
    const { data: endpointAfter } = await service.from('webhook_endpoints').select('active').eq('id', notifierEndpoint || '00000000-0000-0000-0000-000000000000').maybeSingle();
    record(next(), removedNotifier.status === 200 && signedOk && toldType === 'app.uninstalled' && endpointAfter?.active === false,
      `${show(removedNotifier)}; posts ${told.length}; type ${toldType}; signed ${signedOk}; endpoint ${JSON.stringify(endpointAfter)}`);

    // 33. No session JWT anywhere.
    // A storage signed link is a JWT too ({ url, iat, exp }); a session is one naming a user or a role.
    const JWT = /eyJ[A-Za-z0-9_-]{10,}\.([A-Za-z0-9_-]{10,})\.[A-Za-z0-9_-]*/g;
    const isSession = (payload: string) => {
      try {
        const claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as Record<string, unknown>;
        return ['sub', 'role', 'session_id', 'aal'].some((k) => k in claims);
      } catch {
        return true;
      }
    };
    const leaks = seen.flatMap((t) => [...t.matchAll(JWT)].filter((m) => isSession(m[1])).map((m) => m[0].slice(0, 30)));
    record(next(), leaks.length === 0, `found ${leaks.join(', ')}`);
  } finally {
    await publisher.close();
    await teardownOauth(service);
  }
}
