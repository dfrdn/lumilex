import { createHash, generateKeyPairSync, randomBytes, randomUUID, sign, type KeyObject } from 'node:crypto';
import * as http from 'node:http';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createServerClient } from '@supabase/ssr';
import { probeFetch } from './probe-fetch';
import { installForProbe } from './probe-install';
import { removeServiceAccountsForProbe } from './probe-api';
import { nameWithSettings, readInstanceSettings, restoreInstanceSettings } from './probe-settings';
import { mintId } from '../lib/ids';
import { signCompactJws } from '../lib/apps/jws';
import { s256Challenge } from '../lib/oauth/pkce';
import { addDays, manilaToday } from '../lib/dates';

/**
 * The catalog through the real handlers (RFC 0001 phase 3), in its own firm.
 *
 *   firm K — entitled to Connected apps, with it installed: a partner and an admin
 *
 * A fixture publisher on this machine serves a catalog signed with a key the
 * probe generates, the manifests and the content pack it lists, as
 * apps-probe-oauth.ts does: the dev server must be started with
 * PROBE_MANIFEST_ORIGIN naming it. The catalog is trusted on the instance for
 * the length of the run (a global row, deleted by teardown), and every
 * refresh goes through the real cron, `/api/cron/app-catalog`, with
 * CRON_SECRET. The instance's two settings are put back as they were: what
 * they were is written into the fixture catalog's name before either is
 * changed, so the opening teardown of the next run restores them even when
 * this one was killed.
 *
 *   PROBE_MANIFEST_ORIGIN=http://127.0.0.1:54390 npm run dev
 */

const FIXTURE_ORIGIN = process.env.PROBE_MANIFEST_ORIGIN ?? 'http://127.0.0.1:54390';
const PREFIX = 'catalog-probe-';
const SLUG = `${PREFIX}k`;
const PW = 'Catalog-' + Math.random().toString(36).slice(2) + 'A1!';
const CATALOG_HOST = 'catalog.apps.localtest.me';
const CATALOG_URL = `https://${CATALOG_HOST}/catalog.json`;
const ACME = 'acme.apps.localtest.me';
const BAD = 'bad.apps.localtest.me';
const FREE = 'free.apps.localtest.me';
const reverse = (h: string) => h.split('.').reverse().join('.');
const APP = { acme: `${reverse(ACME)}.notifier`, bad: `${reverse(BAD)}.notifier`, free: `${reverse(FREE)}.notifier` };
const PACK_ID = `${reverse(ACME)}.nlrc-pack`;
const PACK_SETS = ['catalog_probe_appeal', 'catalog_probe_mr'];

const PERSONAS = { partner: 'partner', admin: 'admin' } as const;
type Persona = keyof typeof PERSONAS;
const email = (k: Persona) => `${PREFIX}${k}@lumilex.test`;
/** A platform operator, for the resume route: not a member of firm K. */
const OPERATOR_EMAIL = `${PREFIX}operator@lumilex.test`;

export const CATALOG_CHECKS = [
  'probe mode: the dev server reads the catalog from the fixture publisher',
  'control: a catalog signed with a pinned key is cached, and its listings reach the firm',
  'the catalog page lists them, and an app’s page there shows its review',
  'a flipped byte is refused (bad_signature), and the cached copy is unchanged',
  'an older sequence is refused (rollback), and the cached copy is unchanged',
  'an expired catalog is refused, and the cached copy is unchanged',
  'installing from the catalog sends the person to the app’s own page, with this instance named',
  'a manifest whose digest is not the one listed is refused: manifest_mismatch',
  'control: the listed manifest shows Verified on the authorize page',
  'with installs by address off, an unlisted manifest is refused on the page and 403 on the post',
  'with installs by address off, a listed manifest still installs, and records its catalog and review',
  'control: with installs by address on, an unlisted manifest reaches the consent screen',
  'an installation whose manifest is no longer the reviewed digest loses its Verified mark on the next sync, and is counted',
  'a revoked version keeps running while automatic suspension is off, and is counted',
  'a revoked version is suspended on the next sync: its token gets 403 app_suspended, recorded as the system, app.suspended queued and the partner told',
  'approving an admin’s request is refused while installs by address are off, and installs nothing',
  'approving it is refused once a trusted catalog revokes its version, and installs nothing',
  'control: with the revocation lifted, the partner approves the same request',
  'a content pack the firm already holds an id of is refused whole, and adds nothing',
  'a content pack a trusted catalog revokes with * is refused (app_revoked), and adds nothing',
  'an admin cannot add a content pack; a partner reads it first, then adds it, as the firm’s rule sets under the publisher’s proved domain',
  'an operator cannot resume the suspended app while the revocation stands: 403 app_revoked, still suspended, its token still refused',
  'with the revocation lifted, an operator resumes it: active, the same grant, an unsuspend consent and an audit row as the operator in the firm, the partner told, and its token works again',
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

function manifest(host: string, id: string, x: string, version = '1.0.0'): Record<string, unknown> {
  return {
    manifestVersion: 1, id, version, name: `Catalog probe ${host.split('.')[0]}`,
    publisher: { name: 'Catalog Probe Publisher', url: `https://${host}`, email: 'probe@lumilex.test' },
    description: 'A fixture app for the catalog probe.',
    homepage: `https://${host}`, privacyPolicy: `https://${host}/privacy`, support: `https://${host}/support`,
    icon: { png_base64: png64() },
    redirectUris: [`https://${host}/oauth/callback`],
    jwks: { keys: [{ kty: 'OKP', crv: 'Ed25519', x, kid: 'probe-1' }] },
    principal: 'service', serviceRole: 'admin',
    scopes: [{ scope: 'matters:read', why: 'The probe reads matters.' }],
    disclosures: [{ id: 'probe', to: 'Nowhere', what: 'Nothing leaves the test machine.', purpose: 'A probe.', retention: 'None.', location: 'This machine' }],
  };
}

interface Publisher { hits: string[]; serve: Map<string, Buffer>; close: () => Promise<void> }

async function startPublisher(): Promise<Publisher> {
  const origin = new URL(FIXTURE_ORIGIN);
  const serve = new Map<string, Buffer>();
  const hits: string[] = [];
  const server = http.createServer((req, res) => {
    hits.push(req.url ?? '');
    if (req.method === 'POST') { req.resume(); res.writeHead(204); res.end(); return; }
    const body = serve.get(req.url ?? '');
    if (!body) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(body);
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(Number(origin.port || 80), origin.hostname, () => resolve());
  });
  return { hits, serve, close: () => new Promise((r) => server.close(() => r())) };
}

const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');

// ── Fixtures ──────────────────────────────────────────────────────

const fx = { firm: '', catalog: '', operator: '', people: {} as Partial<Record<Persona, string>> };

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

export async function teardownCatalog(service: SupabaseClient): Promise<void> {
  await restoreInstanceSettings(service, CATALOG_URL);
  await service.from('platform_catalogs').delete().eq('url', CATALOG_URL);
  await service.from('platform_app_policy').delete().in('app_id', [APP.acme, APP.bad, APP.free, PACK_ID]);
  const { data: firms } = await service.from('firms').select('id').eq('slug', SLUG);
  const ids = (firms ?? []).map((f) => f.id as string);
  await removeServiceAccountsForProbe(service, ids);
  if (ids.length > 0) {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      for (const table of ['notifications', 'audit_log', 'rule_deadlines', 'rule_sets', 'team', 'firm_integrations']) {
        await service.from(table).delete().in('firm_id', ids);
      }
      const { error } = await service.from('firms').delete().in('id', ids);
      if (!error) break;
      if (attempt === 4) throw new Error(`teardown of firms failed: ${error.message}`);
      await new Promise((r) => setTimeout(r, 1000));
    }
    await service.storage.from('files').remove(ids.flatMap((id) => [APP.acme, APP.free].map((a) => `${id}/apps/${a}/icon.png`)));
  }
  await service.from('platform_operators').delete().eq('email', OPERATOR_EMAIL);
  const { data: list } = await service.auth.admin.listUsers({ perPage: 1000 });
  for (const u of list?.users ?? []) {
    if (u.email?.startsWith(PREFIX) && u.email.endsWith('@lumilex.test')) await service.auth.admin.deleteUser(u.id);
  }
}

async function provision(service: SupabaseClient, catalogKey: string): Promise<void> {
  const { data: cat, error: catErr } = await service.from('platform_catalogs').insert({
    name: nameWithSettings('Catalog probe', await readInstanceSettings(service)), url: CATALOG_URL,
    public_keys: [{ kid: 'probe-cat-1', ed25519_spki_b64: catalogKey }], added_by: randomUUID(),
  }).select('id').single();
  if (catErr) throw new Error(`catalog fixture failed: ${catErr.message}`);
  fx.catalog = cat.id as string;
  await service.from('platform_settings').upsert({ id: true, manifest_url_installs: true, auto_suspend_revoked: false }, { onConflict: 'id' });

  const { data, error } = await service.from('firms').insert({
    slug: SLUG, name: 'Catalog Probe Firm K', short_name: 'CPK', settings: { features: { connected_apps: true } },
  }).select('id').single();
  if (error) throw new Error(`firm insert failed: ${error.message}`);
  fx.firm = data.id as string;
  await insert(service, 'firm_integrations', { firm_id: fx.firm, feature: 'connected_apps', enabled: false, config: {} });
  await installForProbe(service, fx.firm, 'connected_apps', 'catalog-probe');
  for (const [key, role] of Object.entries(PERSONAS) as [Persona, string][]) {
    const personId = mintId('user');
    await insert(service, 'team', {
      notion_id: personId, person_id: personId, name: `Catalog Probe ${key}`, email: email(key), role, active: true,
      auth_user_id: await ensureAuthUser(service, email(key)), firm_id: fx.firm,
    });
    fx.people[key] = personId;
  }
  fx.operator = await ensureAuthUser(service, OPERATOR_EMAIL);
  await insert(service, 'platform_operators', { auth_user_id: fx.operator, email: OPERATOR_EMAIL, name: 'Catalog Probe Operator', active: true });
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

interface Reply { status: number; text: string; json: Record<string, unknown> | null; location: string | null }

export async function runCatalogProbe(opts: {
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
    return { status: res.status, text, json, location: res.headers.get('location') };
  };
  const get = async (path: string, cookie = '') => reply(await probeFetch(`${baseUrl}${path}`, { redirect: 'manual', headers: { cookie } }));
  const call = async (method: string, path: string, cookie: string, body?: unknown, auth?: string) => reply(await probeFetch(`${baseUrl}${path}`, {
    method, redirect: 'manual',
    headers: { cookie, ...(auth ? { Authorization: `Bearer ${auth}` } : {}), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  }));
  const form = async (path: string, body: Record<string, string>, cookie = '') => reply(await probeFetch(`${baseUrl}${path}`, {
    method: 'POST', redirect: 'manual',
    headers: { cookie, origin: baseUrl, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(body).toString(),
  }));
  const show = (r: Reply) => `HTTP ${r.status}${r.location ? ` → ${r.location}` : ''} — ${r.text.replace(/\s+/g, ' ').slice(0, 200)}`;
  const view = (r: Reply) => /data-oauth-view="([a-z]+)"/.exec(r.text)?.[1] ?? null;
  const oauthError = (r: Reply) => /data-oauth-error="([a-z0-9_]+)"/.exec(r.text)?.[1] ?? null;
  const hashes = (r: Reply) => ({
    consent: /data-consent-hash="([^"]*)"/.exec(r.text)?.[1] ?? '',
    sha: /data-manifest-sha256="([^"]*)"/.exec(r.text)?.[1] ?? '',
  });

  console.log('── the catalog: provisioning firm K ──');
  await teardownCatalog(service);
  const catalogKeys = generateKeyPairSync('ed25519');
  await provision(service, catalogKeys.publicKey.export({ format: 'der', type: 'spki' }).toString('base64'));

  let publisher: Publisher;
  try {
    publisher = await startPublisher();
  } catch (err) {
    for (const name of CATALOG_CHECKS) opts.fail(name, `the fixture publisher could not listen on ${FIXTURE_ORIGIN}: ${(err as Error).message}`);
    await teardownCatalog(service);
    return;
  }

  try {
    const c = Object.fromEntries(await Promise.all(
      (Object.keys(PERSONAS) as Persona[]).map(async (k) => [k, await cookieFor(opts.supabaseUrl, opts.anonKey, email(k))]),
    )) as Record<Persona, string>;
    const operatorCookie = await cookieFor(opts.supabaseUrl, opts.anonKey, OPERATOR_EMAIL);
    let i = 0;
    const next = () => CATALOG_CHECKS[i++];

    // The apps and the pack the catalog lists, as their publishers serve them.
    const appKeys = generateKeyPairSync('ed25519');
    const x = (appKeys.publicKey.export({ format: 'jwk' }) as { x: string }).x;
    const acmeBytes = Buffer.from(JSON.stringify(manifest(ACME, APP.acme, x)));
    const badListed = Buffer.from(JSON.stringify(manifest(BAD, APP.bad, x)));
    const badServed = Buffer.from(JSON.stringify({ ...manifest(BAD, APP.bad, x), description: 'Changed after it was listed.' }));
    publisher.serve.set(`/${ACME}/lumilex.json`, acmeBytes);
    publisher.serve.set(`/${BAD}/lumilex.json`, badServed);
    publisher.serve.set(`/${FREE}/lumilex.json`, Buffer.from(JSON.stringify(manifest(FREE, APP.free, x))));
    const checkedOn = addDays(manilaToday(), -30);
    const ruleSet = (id: string) => ({
      format: 'lumilex.rule-set/1', id, version: '1', name: `Catalog probe ${id}`, triggerEventLabel: 'Receipt of the decision',
      applicableMatterTypes: ['Labor'], sources: [{ instrument: 'NLRC Rules', title: 'The NLRC Rules of Procedure' }],
      contributors: [], checkedBy: [{ name: 'Catalog Probe Reviewer', on: checkedOn, against: 'official edition' }],
      deadlines: [{ id: 'file', label: 'File it', legalBasis: 'Rule VI', daysFromTrigger: 10, calendarType: 'calendar', entityType: 'deliverable', isReglementary: true }],
    });
    const packBytes = Buffer.from(JSON.stringify(PACK_SETS.map(ruleSet)));
    publisher.serve.set(`/${ACME}/pack.json`, packBytes);

    const today = manilaToday();
    const review = (s: string) => ({ by: 'Catalog Probe', on: today, expires: addDays(today, 365), review: 'security-review-v1', manifest_sha256: s });
    const doc = (sequence: number, over: Record<string, unknown> = {}) => ({
      format: 'lumilex.catalog/1',
      issued_at: new Date(Date.now() - 60_000).toISOString(),
      expires_at: new Date(Date.now() + 7 * 86_400_000).toISOString(),
      sequence,
      publishers: [
        { id: 'acme', name: 'Catalog Probe Publisher', verified_domain: ACME, security_contact: 'security@lumilex.test' },
        { id: 'bad', name: 'Catalog Probe Bad', verified_domain: BAD },
      ],
      apps: [
        {
          id: APP.acme, kind: 'connected', publisher: 'acme', name: 'Catalog probe notifier', summary: 'A listed app.',
          categories: ['integrations'], install_url: `https://${ACME}/install`,
          versions: [{ version: '1.0.0', manifest_url: `https://${ACME}/lumilex.json`, sha256: sha(acmeBytes) }],
          verified: review(sha(acmeBytes)),
        },
        {
          id: APP.bad, kind: 'connected', publisher: 'bad', name: 'Catalog probe changed app', summary: 'Changed after listing.',
          categories: [], install_url: `https://${BAD}/install`,
          versions: [{ version: '1.0.0', manifest_url: `https://${BAD}/lumilex.json`, sha256: sha(badListed) }],
        },
        {
          id: PACK_ID, kind: 'content', publisher: 'acme', name: 'Catalog probe pack', summary: 'Two rule sets.', categories: ['deadlines'],
          content: { format: 'lumilex.rule-set/1', url: `https://${ACME}/pack.json`, sha256: sha(packBytes) },
        },
      ],
      revoked: [],
      ...over,
    });
    const publish = (body: Buffer, sigOver?: Buffer) => {
      publisher.serve.set(`/${CATALOG_HOST}/catalog.json`, body);
      publisher.serve.set(`/${CATALOG_HOST}/catalog.json.sig`, sigOver ?? Buffer.from(JSON.stringify({
        kid: 'probe-cat-1', sig: sign(null, body, catalogKeys.privateKey as KeyObject).toString('base64'),
      })));
    };
    const sync = () => call('GET', '/api/cron/app-catalog', '', undefined, process.env.CRON_SECRET);
    const outcome = (r: Reply) => ((r.json?.catalogs ?? []) as { catalogId: string; outcome: string; reason?: string }[]).find((x) => x.catalogId === fx.catalog);
    const cached = async () => (await service.from('platform_catalog_cache').select('sequence, sha256').eq('catalog_id', fx.catalog).maybeSingle()).data as { sequence: number; sha256: string } | null;

    // 1–2. A good catalog.
    const good = Buffer.from(JSON.stringify(doc(10)));
    publish(good);
    const first = await sync();
    const on = first.status === 200 && publisher.hits.some((h) => h.startsWith(`/${CATALOG_HOST}/`));
    record(next(), on, `${show(first)}; publisher hits ${publisher.hits.length}`);
    if (!on) {
      for (const name of CATALOG_CHECKS.slice(1)) opts.fail(name, `the dev server is not in probe mode, or CRON_SECRET differs: start it with PROBE_MANIFEST_ORIGIN=${FIXTURE_ORIGIN}`);
      return;
    }
    const listed = await call('GET', '/api/apps/catalog', c.partner);
    const ids = ((listed.json?.items ?? []) as { id: string }[]).map((x) => x.id);
    record(next(), outcome(first)?.outcome === 'updated' && (await cached())?.sequence === 10
      && [APP.acme, APP.bad, PACK_ID].every((id) => ids.includes(id)),
      `${JSON.stringify(outcome(first))}; listed ${ids.join(', ')}`);

    const page = await get('/dashboard/apps/catalog', c.partner);
    const detail = await get(`/dashboard/apps/catalog/${APP.acme}`, c.partner);
    const packPage = await get(`/dashboard/apps/catalog/${PACK_ID}`, c.admin);
    record(next(), page.status === 200 && page.text.includes(`data-catalog-item="${APP.acme}"`) && page.text.includes(`data-catalog-item="${PACK_ID}"`)
      && detail.status === 200 && /data-verified="yes"/.test(detail.text) && detail.text.includes('Catalog Probe Publisher')
      && packPage.status === 200 && packPage.text.includes('A partner adds content packs'),
      `list ${page.status}; detail ${detail.status} verified ${/data-verified="yes"/.test(detail.text)}; pack ${packPage.status}`);

    // 3–5. Refusals keep the last good copy.
    const tampered = Buffer.from(JSON.stringify(doc(11)));
    const tamperedSig = Buffer.from(JSON.stringify({ kid: 'probe-cat-1', sig: sign(null, tampered, catalogKeys.privateKey).toString('base64') }));
    const flipped = Buffer.from(tampered);
    flipped[flipped.indexOf('Catalog probe notifier')] ^= 0x01;
    publish(flipped, tamperedSig);
    const flippedRun = await sync();
    const { data: errRow } = await service.from('platform_catalogs').select('last_error').eq('id', fx.catalog).maybeSingle();
    record(next(), outcome(flippedRun)?.reason === 'bad_signature' && (await cached())?.sha256 === sha(good) && /bad_signature/.test(String(errRow?.last_error)),
      `${JSON.stringify(outcome(flippedRun))}; cache ${JSON.stringify(await cached())}; error ${errRow?.last_error}`);
    publish(Buffer.from(JSON.stringify(doc(9))));
    const older = await sync();
    record(next(), outcome(older)?.reason === 'rollback' && (await cached())?.sequence === 10, `${JSON.stringify(outcome(older))}`);
    publish(Buffer.from(JSON.stringify(doc(12, { issued_at: new Date(Date.now() - 3 * 86_400_000).toISOString(), expires_at: new Date(Date.now() - 60_000).toISOString() }))));
    const expired = await sync();
    record(next(), outcome(expired)?.reason === 'expired' && (await cached())?.sequence === 10, `${JSON.stringify(outcome(expired))}`);
    publish(good);

    // 6. From the catalog to the app's own page.
    const started = await call('POST', `/api/apps/catalog/${APP.acme}/install`, c.partner, {});
    const redirect = String(started.json?.redirect ?? '');
    record(next(), started.status === 200 && redirect.startsWith(`https://${ACME}/install?`)
      && new URL(redirect).searchParams.get('lumilex') === new URL(baseUrl).origin, show(started));

    // 7–8. The digest pin, through the authorize page.
    const verifier = () => randomBytes(32).toString('base64url');
    const query = (host: string, id: string, v = verifier()) => ({
      q: new URLSearchParams({
        response_type: 'code', client_id: id, manifest_url: `https://${host}/lumilex.json`, redirect_uri: `https://${host}/oauth/callback`,
        scope: 'matters:read', state: `st-${randomUUID()}`, code_challenge: s256Challenge(v), code_challenge_method: 'S256', grant: 'install',
      }).toString(),
      verifier: v,
    });
    const mismatch = await get(`/oauth/authorize?${query(BAD, APP.bad).q}`, c.partner);
    record(next(), oauthError(mismatch) === 'manifest_mismatch' && !mismatch.location, `${oauthError(mismatch)}; ${show(mismatch)}`);
    const acmeQuery = query(ACME, APP.acme);
    const acmePage = await get(`/oauth/authorize?${acmeQuery.q}`, c.partner);
    record(next(), view(acmePage) === 'install' && /data-verified="yes"/.test(acmePage.text), `view ${view(acmePage)}; ${show(acmePage)}`);

    // 9–11. Installs by address, off and on.
    await service.from('platform_settings').update({ manifest_url_installs: false }).eq('id', true);
    const freeQuery = query(FREE, APP.free);
    const offPage = await get(`/oauth/authorize?${freeQuery.q}`, c.partner);
    const offPost = await form('/api/oauth/authorize', { query: freeQuery.q, decision: 'allow', agree: 'on', consent_hash: `sha256:${'0'.repeat(64)}`, manifest_sha256: '0'.repeat(64) }, c.partner);
    const { count: freeInstalls } = await service.from('app_installations').select('id', { count: 'exact', head: true }).eq('firm_id', fx.firm).eq('app_id', APP.free);
    record(next(), oauthError(offPage) === 'manifest_url_installs_disabled' && offPost.status === 403
      && offPost.json?.error === 'manifest_url_installs_disabled' && freeInstalls === 0,
      `page ${oauthError(offPage)}; post ${show(offPost)}; installs ${freeInstalls}`);

    const listedPage = await get(`/oauth/authorize?${acmeQuery.q}`, c.partner);
    const h = hashes(listedPage);
    const installed = await form('/api/oauth/authorize', {
      query: acmeQuery.q, decision: 'allow', agree: 'on', consent_hash: h.consent, manifest_sha256: h.sha,
    }, c.partner);
    const code = installed.location ? new URL(installed.location).searchParams.get('code') ?? '' : '';
    const { data: inst } = await service.from('app_installations').select('id, status, catalog_id, verified, manifest_sha256')
      .eq('firm_id', fx.firm).eq('app_id', APP.acme).neq('status', 'removed').maybeSingle();
    const verified = inst?.verified as { manifest_sha256?: string; by?: string } | null;
    record(next(), view(listedPage) === 'install' && installed.status === 303 && /^lmx_code_/.test(code)
      && inst?.catalog_id === fx.catalog && verified?.manifest_sha256 === sha(acmeBytes) && inst?.manifest_sha256 === sha(acmeBytes),
      `view ${view(listedPage)}; ${show(installed)}; ${JSON.stringify(inst)}`);

    await service.from('platform_settings').update({ manifest_url_installs: true }).eq('id', true);
    const onPage = await get(`/oauth/authorize?${query(FREE, APP.free).q}`, c.partner);
    record(next(), onPage.status === 200 && view(onPage) === 'install' && /data-verified="no"/.test(onPage.text), `view ${view(onPage)}; ${oauthError(onPage)}`);

    type FirmResult = { firmId?: string; firm?: { id: string }; result?: { revokedRunning?: number; suspended?: number; verifiedCleared?: number } };
    const firmRow = (r: Reply) => ((r.json?.results ?? []) as FirmResult[]).find((x) => (x.firmId ?? x.firm?.id) === fx.firm);

    // 12. A digest that is no longer the one reviewed takes the mark away.
    const { data: marked } = await service.from('app_installations').select('verified').eq('id', inst?.id ?? '').maybeSingle();
    await service.from('app_installations')
      .update({ verified: { ...(marked?.verified as Record<string, unknown>), manifest_sha256: 'f'.repeat(64) } }).eq('id', inst?.id ?? '');
    const unmarkRun = await sync();
    const { data: unmarked } = await service.from('app_installations').select('verified, status').eq('id', inst?.id ?? '').maybeSingle();
    record(next(), !!marked?.verified && unmarked?.verified === null && unmarked?.status === 'active' && firmRow(unmarkRun)?.result?.verifiedCleared === 1,
      `before ${JSON.stringify(marked)}; after ${JSON.stringify(unmarked)}; firm row ${JSON.stringify(firmRow(unmarkRun))}`);

    // 13–14. Revocation.
    const aud = `${baseUrl}/api/oauth/token`;
    const now = () => Math.floor(Date.now() / 1000);
    const assertion = () => signCompactJws({ iss: APP.acme, sub: APP.acme, aud, iat: now(), exp: now() + 120, jti: randomUUID() }, appKeys.privateKey, 'probe-1');
    const tokens = await form('/api/oauth/token', {
      grant_type: 'authorization_code', code, redirect_uri: `https://${ACME}/oauth/callback`, code_verifier: acmeQuery.verifier,
      client_assertion_type: 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer', client_assertion: assertion(),
    });
    const access = String(tokens.json?.access_token ?? '');
    const before = await call('GET', '/api/v1/me', '', undefined, access);

    publish(Buffer.from(JSON.stringify(doc(13, { revoked: [{ app: APP.acme, versions: ['1.0.0'], reason: 'Catalog probe revocation', on: today }] }))));
    const kept = await sync();
    const keptRow = firmRow(kept);
    const { data: stillActive } = await service.from('app_installations').select('status').eq('id', inst?.id ?? '').maybeSingle();
    const stillWorks = await call('GET', '/api/v1/me', '', undefined, access);
    record(next(), before.status === 200 && stillActive?.status === 'active' && stillWorks.status === 200 && keptRow?.result?.revokedRunning === 1,
      `token ${before.status} → ${stillWorks.status}; status ${stillActive?.status}; firm row ${JSON.stringify(keptRow)}`);

    await service.from('platform_settings').update({ auto_suspend_revoked: true }).eq('id', true);
    const suspendRun = await sync();
    const { data: suspended } = await service.from('app_installations').select('status, suspended_reason').eq('id', inst?.id ?? '').maybeSingle();
    const after = await call('GET', '/api/v1/me', '', undefined, access);
    let audit: { actor_type: string; performed_by: string; action: string }[] = [];
    for (let attempt = 0; attempt < 10 && audit.length === 0; attempt += 1) {
      const { data } = await service.from('audit_log').select('actor_type, performed_by, action').eq('firm_id', fx.firm).eq('action', 'suspended_by_catalog');
      audit = (data ?? []) as typeof audit;
      if (audit.length === 0) await new Promise((r) => setTimeout(r, 300));
    }
    const { data: consent } = await service.from('app_consents').select('action, actor_type, actor_id').eq('firm_id', fx.firm).eq('action', 'suspend');
    const { data: events } = await service.from('app_events').select('type, actor_type').eq('firm_id', fx.firm).eq('installation_id', inst?.id ?? '').eq('type', 'app.suspended');
    const { data: told } = await service.from('notifications').select('person_id, type, title').eq('firm_id', fx.firm)
      .eq('type', 'app_change').eq('entity_id', APP.acme).ilike('title', '%suspended%');
    record(next(), suspendRun.status === 200 && suspended?.status === 'suspended' && after.status === 403 && after.json?.code === 'app_suspended'
      && audit.some((a) => a.actor_type === 'system' && a.performed_by === `catalog:${fx.catalog}`)
      && (consent ?? []).some((r) => r.actor_type === 'system' && r.actor_id === `catalog:${fx.catalog}`)
      && (events ?? []).length === 1 && (told ?? []).some((n) => n.person_id === fx.people.partner) && firmRow(suspendRun)?.result?.suspended === 1,
      `status ${JSON.stringify(suspended)}; token ${show(after)}; audit ${JSON.stringify(audit)}; consent ${JSON.stringify(consent)}; events ${JSON.stringify(events)}; told ${JSON.stringify(told)}`);

    // 15–17. An admin's request, decided after the catalog changed its answer.
    const asked = query(FREE, APP.free);
    const askPage = await get(`/oauth/authorize?${asked.q}`, c.admin);
    const ah = hashes(askPage);
    const askPost = await form('/api/oauth/authorize', { query: asked.q, decision: 'allow', agree: 'on', consent_hash: ah.consent, manifest_sha256: ah.sha }, c.admin);
    const { data: request } = await service.from('app_install_requests').select('id, status').eq('firm_id', fx.firm).eq('app_id', APP.free).eq('status', 'pending').maybeSingle();
    const freeHash = String((await call('GET', `/api/apps/${APP.free}/consent`, c.partner)).json?.consentHash ?? '');
    const approve = () => call('POST', `/api/apps/requests/${request?.id ?? 'none'}/approve`, c.partner, { consentHash: freeHash });
    const freeState = async () => {
      const [{ count }, { data: req }] = await Promise.all([
        service.from('app_installations').select('id', { count: 'exact', head: true }).eq('firm_id', fx.firm).eq('app_id', APP.free).neq('status', 'removed'),
        service.from('app_install_requests').select('status').eq('id', request?.id ?? '').maybeSingle(),
      ]);
      return { installs: count ?? -1, request: req?.status ?? null };
    };

    await service.from('platform_settings').update({ manifest_url_installs: false }).eq('id', true);
    const offApprove = await approve();
    const offState = await freeState();
    await service.from('platform_settings').update({ manifest_url_installs: true }).eq('id', true);
    record(next(), view(askPage) === 'request' && askPost.status === 303 && !!request?.id && /^sha256:/.test(freeHash)
      && offApprove.status === 403 && offApprove.json?.error === 'manifest_url_installs_disabled' && offState.installs === 0 && offState.request === 'pending',
      `view ${view(askPage)}; ${show(askPost)}; request ${request?.id}; approve ${show(offApprove)}; ${JSON.stringify(offState)}`);

    const acmeRevoked = { app: APP.acme, versions: ['1.0.0'], reason: 'Catalog probe revocation', on: today };
    publish(Buffer.from(JSON.stringify(doc(14, { revoked: [acmeRevoked, { app: APP.free, versions: ['1.0.0'], reason: 'Catalog probe revocation', on: today }] }))));
    const freeRevokedRun = await sync();
    const revokedApprove = await approve();
    const revokedState = await freeState();
    record(next(), outcome(freeRevokedRun)?.outcome === 'updated' && revokedApprove.status === 403 && revokedApprove.json?.error === 'app_revoked'
      && revokedState.installs === 0 && revokedState.request === 'pending',
      `${JSON.stringify(outcome(freeRevokedRun))}; approve ${show(revokedApprove)}; ${JSON.stringify(revokedState)}`);

    publish(Buffer.from(JSON.stringify(doc(15, { revoked: [acmeRevoked] }))));
    const liftedRun = await sync();
    const liftedApprove = await approve();
    const liftedState = await freeState();
    record(next(), outcome(liftedRun)?.outcome === 'updated' && liftedApprove.status === 200 && liftedState.installs === 1 && liftedState.request === 'approved',
      `${JSON.stringify(outcome(liftedRun))}; approve ${show(liftedApprove)}; ${JSON.stringify(liftedState)}`);

    // 18–21. A content pack.
    const { error: ownErr } = await service.from('rule_sets').insert({
      firm_id: fx.firm, id: PACK_SETS[1], name: 'The firm’s own set', trigger_event_label: 'Receipt', source: 'firm',
    });
    const readFirst = await call('POST', `/api/apps/catalog/${PACK_ID}/install`, c.partner, {});
    const hash = String(readFirst.json?.consentHash ?? '');
    const conflict = await call('POST', `/api/apps/catalog/${PACK_ID}/install`, c.partner, { consentHash: hash });
    const { data: afterConflict } = await service.from('rule_sets').select('id, source').eq('firm_id', fx.firm).in('id', PACK_SETS);
    record(next(), !ownErr && readFirst.status === 409 && readFirst.json?.error === 'consent_required' && /^sha256:/.test(hash)
      && conflict.status === 409 && conflict.json?.error === 'content_conflict'
      && JSON.stringify((afterConflict ?? []).map((r) => r.source)) === JSON.stringify(['firm']),
      `${ownErr?.message ?? ''} read ${readFirst.status}; ${show(conflict)}; sets ${JSON.stringify(afterConflict)}`);

    await service.from('rule_sets').delete().eq('firm_id', fx.firm).eq('id', PACK_SETS[1]);

    publish(Buffer.from(JSON.stringify(doc(16, { revoked: [acmeRevoked, { app: PACK_ID, versions: ['*'], reason: 'Catalog probe pack withdrawn', on: today }] }))));
    const packRevokedRun = await sync();
    const revokedPack = await call('POST', `/api/apps/catalog/${PACK_ID}/install`, c.partner, { consentHash: hash });
    const { count: afterRevoked } = await service.from('rule_sets').select('id', { count: 'exact', head: true }).eq('firm_id', fx.firm).in('id', PACK_SETS);
    const { count: packInstalls } = await service.from('app_installations').select('id', { count: 'exact', head: true }).eq('firm_id', fx.firm).eq('app_id', PACK_ID);
    record(next(), outcome(packRevokedRun)?.outcome === 'updated' && revokedPack.status === 403 && revokedPack.json?.error === 'app_revoked'
      && afterRevoked === 0 && packInstalls === 0,
      `${JSON.stringify(outcome(packRevokedRun))}; ${show(revokedPack)}; sets ${afterRevoked}; installs ${packInstalls}`);
    publish(Buffer.from(JSON.stringify(doc(17, { revoked: [acmeRevoked] }))));
    await sync();

    const asAdmin = await call('POST', `/api/apps/catalog/${PACK_ID}/install`, c.admin, { consentHash: hash });
    const { count: afterAdmin } = await service.from('rule_sets').select('id', { count: 'exact', head: true }).eq('firm_id', fx.firm).in('id', PACK_SETS);
    const added = await call('POST', `/api/apps/catalog/${PACK_ID}/install`, c.partner, { consentHash: hash });
    const { data: sets } = await service.from('rule_sets').select('id, source, publisher').eq('firm_id', fx.firm).in('id', PACK_SETS);
    const { data: packInst } = await service.from('app_installations').select('kind, status, catalog_id').eq('firm_id', fx.firm).eq('app_id', PACK_ID).maybeSingle();
    const { data: packConsent } = await service.from('app_consents').select('action, consent_hash').eq('firm_id', fx.firm).eq('app_id', PACK_ID);
    record(next(), asAdmin.status === 403 && afterAdmin === 0 && added.status === 200 && added.json?.created === 2
      && (sets ?? []).length === 2 && (sets ?? []).every((s) => s.source === 'content' && s.publisher === ACME)
      && packInst?.kind === 'content' && packInst.status === 'active' && packInst.catalog_id === fx.catalog
      && (packConsent ?? []).some((r) => r.action === 'install' && r.consent_hash === hash),
      `admin ${show(asAdmin)} (${afterAdmin} sets); partner ${show(added)}; sets ${JSON.stringify(sets)}; ${JSON.stringify(packInst)}`);

    // 22–23. Resuming the suspended app, from /platform.
    const resumePath = `/api/platform/firms/${fx.firm}/apps/${inst?.id ?? 'none'}/resume`;
    const grantOf = async () => (await service.from('app_installations')
      .select('status, suspended_reason, granted_scopes, manifest_sha256, app_version').eq('id', inst?.id ?? '').maybeSingle()).data as
      { status: string; suspended_reason: string | null; granted_scopes: string[]; manifest_sha256: string; app_version: string } | null;
    const beforeResume = await grantOf();
    const whileRevoked = await call('POST', resumePath, operatorCookie, {});
    const stillSuspended = await grantOf();
    const stillRefused = await call('GET', '/api/v1/me', '', undefined, access);
    record(next(), whileRevoked.status === 403 && whileRevoked.json?.code === 'app_revoked'
      && stillSuspended?.status === 'suspended' && stillRefused.status === 403 && stillRefused.json?.code === 'app_suspended',
      `resume ${show(whileRevoked)}; row ${JSON.stringify(stillSuspended)}; token ${show(stillRefused)}`);

    publish(Buffer.from(JSON.stringify(doc(18, { revoked: [] }))));
    const unrevokedRun = await sync();
    const resumed = await call('POST', resumePath, operatorCookie, {});
    const afterResume = await grantOf();
    const works = await call('GET', '/api/v1/me', '', undefined, access);
    const { data: unsuspend } = await service.from('app_consents').select('actor_type, actor_id')
      .eq('firm_id', fx.firm).eq('installation_id', inst?.id ?? '').eq('action', 'unsuspend');
    let resumeAudit: { actor_type: string; performed_by: string }[] = [];
    for (let attempt = 0; attempt < 10 && resumeAudit.length === 0; attempt += 1) {
      const { data } = await service.from('audit_log').select('actor_type, performed_by').eq('firm_id', fx.firm).eq('action', 'resumed');
      resumeAudit = (data ?? []) as typeof resumeAudit;
      if (resumeAudit.length === 0) await new Promise((r) => setTimeout(r, 300));
    }
    const { data: toldResumed } = await service.from('notifications').select('person_id').eq('firm_id', fx.firm)
      .eq('type', 'app_change').eq('entity_id', APP.acme).ilike('title', '%resumed%');
    record(next(), outcome(unrevokedRun)?.outcome === 'updated' && resumed.status === 200
      && afterResume?.status === 'active' && afterResume.suspended_reason === null
      && JSON.stringify(afterResume.granted_scopes) === JSON.stringify(beforeResume?.granted_scopes)
      && afterResume.manifest_sha256 === beforeResume?.manifest_sha256 && afterResume.app_version === beforeResume?.app_version
      && (unsuspend ?? []).length === 1 && unsuspend?.[0]?.actor_type === 'operator' && unsuspend[0].actor_id === fx.operator
      && resumeAudit.some((a) => a.actor_type === 'operator' && a.performed_by === fx.operator)
      && (toldResumed ?? []).some((n) => n.person_id === fx.people.partner) && works.status === 200,
      `${JSON.stringify(outcome(unrevokedRun))}; resume ${show(resumed)}; row ${JSON.stringify(afterResume)}; consent ${JSON.stringify(unsuspend)}; audit ${JSON.stringify(resumeAudit)}; told ${JSON.stringify(toldResumed)}; token ${show(works)}`);
  } finally {
    await publisher.close();
    await teardownCatalog(service);
  }
}
