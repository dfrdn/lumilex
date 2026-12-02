import { generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto';
import * as http from 'node:http';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createServerClient } from '@supabase/ssr';
import { probeFetch } from './probe-fetch';
import { installForProbe } from './probe-install';
import { removeServiceAccountsForProbe } from './probe-api';
import { FIXTURE_ORIGIN } from './apps-probe-oauth';
import { mintId } from '../lib/ids';
import { signCompactJws } from '../lib/apps/jws';
import { s256Challenge } from '../lib/oauth/pkce';
import { DEFAULT_PROPOSALS_PER_DAY } from '../lib/firm/limits';

/**
 * Agent apps and the Suggestions screen through the real handlers (RFC 0001
 * phase 2c): a connected app with two agents, installed by a partner, filing
 * suggestions through POST /api/v1/proposals, and people deciding them.
 *
 *   firm G — a partner, an admin, a lawyer on matter M1, a lawyer on no
 *            matter; Connected apps installed; one deadline rule set
 *   firm H — a partner and a matter of its own: a refusal there is about firms
 *
 * Every deny is followed by counting what it could have written: suggestions,
 * runs, tasks and chains. Like the other connected-app halves it needs the dev
 * server started with PROBE_MANIFEST_ORIGIN.
 */

const PREFIX = 'agent-probe-';
const SLUGS = { G: `${PREFIX}g`, H: `${PREFIX}h` };
const PW = 'Agent-' + Math.random().toString(36).slice(2) + 'A1!';
const HOST = 'docket.apps.localtest.me';
const APP_ID = 'me.localtest.apps.docket.docket-watcher';
const BAD = { host: 'writer.apps.localtest.me', id: 'me.localtest.apps.writer.task-writer' };
const REDIRECT = `https://${HOST}/oauth/callback`;
const AGENT = `app:${APP_ID}:docket-watcher`;
const QUIET = `app:${APP_ID}:quiet`;

const PERSONAS = {
  partner: { firm: 'G', role: 'partner' },
  admin: { firm: 'G', role: 'admin' },
  lawyer: { firm: 'G', role: 'lawyer' },
  outsider: { firm: 'G', role: 'lawyer' },
  otherPartner: { firm: 'H', role: 'partner' },
} as const;
type Persona = keyof typeof PERSONAS;
const email = (k: Persona) => `${PREFIX}${k.toLowerCase()}@lumilex.test`;

export const AGENT_CHECKS = [
  'a manifest declaring agents beside tasks:write is refused at authorize, and nothing installs',
  'an app with agents installs through the consent page: each agent registered globally from its manifest, and for the firm at May suggest',
  'control: a registered agent files a suggestion (201), in one run of its own, audited as the agent on behalf of nobody',
  'the same dedupe key files nothing new and returns the first',
  'an agent its manifest does not declare is 403 agent_not_permitted, and nothing is filed or run',
  'an agent approved to suggest only tasks is 403 agent_not_permitted filing a deadline chain, and nothing is filed or run',
  'a lawyer in a firm with partners cannot switch an agent; an admin can, and an agent switched off is 403 until it is switched back',
  'a matter the app cannot read is 404, the same as one that does not exist, and nothing is filed',
  'an invalid payload, or a day not on the calendar, is 400, and nothing is filed',
  'a staff session cannot file through /api/v1/proposals',
  'the 201st suggestion of the Manila day is 429, and nothing is filed or run',
  'a firm’s own lower ceiling: two left gives 201, 201, then 429 from the route and PT429 from the trigger; another firm’s lower ceiling does not reach this one',
  'the app lists its own suggestions, naming nobody',
  'the Suggestions page shows the lawyer on the matter its suggestion, labelled as from an outside app, and the sidebar counts it; the outsider sees none',
  'a lawyer not on the matter, and a partner of another firm, get 404 accepting or dismissing it, and it stays pending',
  'a lawyer accepting a deadline chain they could not start directly gets the same 403 as POST /api/deadlines, it stays pending and nothing is created',
  'the lawyer on the matter accepts a task: created as them, audited as a person naming the app and agent, the suggestion confirmed',
  'a double accept executes once',
  'edit and accept takes the person’s edits, and an edit naming another matter is refused',
  'the app’s list returns the payload it filed, never the person’s edits, and takes updated_since',
  'control: a partner accepts the deadline chain, which creates the chain on the matter',
  'dismissing records the reason, and a decided suggestion cannot be decided again',
  'the filing app is told proposal.decided for each decision, and nothing else is',
  'uninstalling the app switches its agents off and lapses its waiting suggestions, and its token is refused',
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

function manifest(host: string, id: string, x: string, scopes: string[]): Record<string, unknown> {
  return {
    manifestVersion: 1,
    id,
    version: '1.0.0',
    name: 'Agent probe docket watcher',
    publisher: { name: 'Probe Publisher', url: `https://${host}`, email: 'probe@lumilex.test' },
    description: 'A fixture app for the agent probe.',
    homepage: `https://${host}`,
    privacyPolicy: `https://${host}/privacy`,
    support: `https://${host}/support`,
    icon: { png_base64: png64() },
    redirectUris: [`https://${host}/oauth/callback`],
    jwks: { keys: [{ kty: 'OKP', crv: 'Ed25519', x, kid: 'agent-1' }] },
    principal: 'service',
    serviceRole: 'admin',
    scopes: scopes.map((scope) => ({ scope, why: `The probe uses ${scope}.` })),
    disclosures: [{ id: 'probe', to: 'Nowhere', what: 'Nothing leaves the test machine.', purpose: 'A probe.', retention: 'None.', location: 'This machine' }],
    agents: [
      { key: 'docket-watcher', name: 'Docket watcher', description: 'Reads court orders and suggests what follows.', proposes: ['task', 'deadline_chain'] },
      { key: 'quiet', name: 'Quiet agent', description: 'Files nothing in this probe.', proposes: ['task'] },
    ],
  };
}

const firm: Record<'G' | 'H', string> = { G: '', H: '' };
const people: Partial<Record<Persona, string>> = {};
const rec = { client: '', m1: '', m2: '', mH: '', ruleSet: 'agent-probe-answer' };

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

export async function teardownAgents(service: SupabaseClient): Promise<void> {
  const { data: firms } = await service.from('firms').select('id').in('slug', Object.values(SLUGS));
  const ids = (firms ?? []).map((f) => f.id as string);
  await removeServiceAccountsForProbe(service, ids);
  if (ids.length > 0) {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      for (const table of [
        'agent_proposals', 'agent_runs', 'app_events', 'notifications', 'audit_log', 'chat_channels', 'deadline_chain_items',
        'deadline_chains', 'hearings', 'tasks', 'deliverables', 'rule_deadlines', 'rule_sets', 'team', 'firm_integrations',
        'matters', 'clients',
      ]) {
        await service.from(table).delete().in('firm_id', ids);
      }
      const { error } = await service.from('firms').delete().in('id', ids);
      if (!error) break;
      if (attempt === 4) throw new Error(`teardown of firms failed: ${error.message}`);
      await new Promise((r) => setTimeout(r, 1000));
    }
    await service.storage.from('files').remove(ids.flatMap((id) => [`${id}/apps/${APP_ID}/icon.png`]));
  }
  await service.from('agents').delete().like('id', `app:${APP_ID}:%`);
  await service.from('agents').delete().like('id', `app:${BAD.id}:%`);
  const { data: list } = await service.auth.admin.listUsers({ perPage: 1000 });
  for (const u of list?.users ?? []) {
    if (u.email?.startsWith(PREFIX) && u.email.endsWith('@lumilex.test')) await service.auth.admin.deleteUser(u.id);
  }
}

async function provision(service: SupabaseClient): Promise<void> {
  for (const which of ['G', 'H'] as const) {
    const { data, error } = await service.from('firms').insert({
      slug: SLUGS[which], name: `Agent Probe Firm ${which}`, short_name: `AP${which}`,
      settings: { features: { connected_apps: true } },
    }).select('id').single();
    if (error) throw new Error(`firm insert failed: ${error.message}`);
    firm[which] = data.id as string;
    await insert(service, 'firm_integrations', { firm_id: firm[which], feature: 'connected_apps', enabled: false, config: {} });
    await installForProbe(service, firm[which], 'connected_apps', 'agent-probe');
  }
  for (const [key, p] of Object.entries(PERSONAS) as [Persona, (typeof PERSONAS)[Persona]][]) {
    const personId = mintId('user');
    await insert(service, 'team', {
      notion_id: personId, person_id: personId, name: `Agent Probe ${key}`, email: email(key), role: p.role, active: true,
      auth_user_id: await ensureAuthUser(service, email(key)), firm_id: firm[p.firm],
    });
    people[key] = personId;
  }
  rec.client = mintId('client');
  await insert(service, 'clients', { notion_id: rec.client, name: 'Agent Probe Client', firm_id: firm.G });
  rec.m1 = mintId('matter');
  rec.m2 = mintId('matter');
  rec.mH = mintId('matter');
  await insert(service, 'matters', {
    notion_id: rec.m1, name: 'Agent Probe Matter 1', client_id: rec.client, client_name: 'Agent Probe Client', team_person_ids: [people.lawyer], firm_id: firm.G,
  });
  await insert(service, 'matters', {
    notion_id: rec.m2, name: 'Agent Probe Matter 2', client_id: rec.client, client_name: 'Agent Probe Client', team_person_ids: [people.lawyer], firm_id: firm.G,
  });
  const hClient = mintId('client');
  await insert(service, 'clients', { notion_id: hClient, name: 'Agent Probe H Client', firm_id: firm.H });
  await insert(service, 'matters', { notion_id: rec.mH, name: 'Agent Probe H Matter', client_id: hClient, client_name: 'Agent Probe H Client', team_person_ids: [people.otherPartner], firm_id: firm.H });
  await insert(service, 'rule_sets', {
    firm_id: firm.G, id: rec.ruleSet, name: 'Agent probe answer', trigger_event_label: 'Receipt of summons', source: 'firm',
  });
  await insert(service, 'rule_deadlines', {
    firm_id: firm.G, rule_set_id: rec.ruleSet, id: 'answer', label: 'File the answer', days_from_trigger: 30,
    calendar_type: 'calendar', entity_type: 'deliverable', sort_order: 0,
  });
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

export async function runAgentProbe(opts: {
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
  const show = (r: Reply) => `HTTP ${r.status}${r.location ? ` → ${r.location}` : ''} — ${r.text.replace(/\s+/g, ' ').slice(0, 200)}`;
  const hashes = (r: Reply) => ({
    consent: /data-consent-hash="([^"]*)"/.exec(r.text)?.[1] ?? '',
    sha: /data-manifest-sha256="([^"]*)"/.exec(r.text)?.[1] ?? '',
  });
  const count = async (table: string, filter: (q: ReturnType<ReturnType<SupabaseClient['from']>['select']>) => unknown) => {
    const q = service.from(table).select('*', { count: 'exact', head: true });
    const { count: n } = await (filter(q) as unknown as Promise<{ count: number | null }>);
    return n ?? 0;
  };
  const proposals = () => count('agent_proposals', (q) => q.eq('firm_id', firm.G));
  const runs = () => count('agent_runs', (q) => q.eq('firm_id', firm.G));

  console.log('── agents: provisioning firms G and H ──');
  await teardownAgents(service);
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
    for (const name of AGENT_CHECKS) opts.fail(name, `the fixture publisher could not listen on ${FIXTURE_ORIGIN}: ${(err as Error).message}`);
    await teardownAgents(service);
    return;
  }

  try {
    const keys = generateKeyPairSync('ed25519');
    const x = (keys.publicKey.export({ format: 'jwk' }) as { x: string }).x;
    serve.set(`/${HOST}/lumilex.json`, manifest(HOST, APP_ID, x, ['matters:read', 'proposals:write']));
    serve.set(`/${BAD.host}/lumilex.json`, manifest(BAD.host, BAD.id, x, ['matters:read', 'tasks:write', 'proposals:write']));

    const c = Object.fromEntries(await Promise.all(
      (Object.keys(PERSONAS) as Persona[]).map(async (k) => [k, await cookieFor(opts.supabaseUrl, opts.anonKey, email(k))]),
    )) as Record<Persona, string>;
    let i = 0;
    const next = () => AGENT_CHECKS[i++];

    const authorize = async (host: string, id: string, scope: string) => {
      const verifier = randomBytes(32).toString('base64url');
      const q = new URLSearchParams({
        response_type: 'code', client_id: id, manifest_url: `https://${host}/lumilex.json`,
        redirect_uri: `https://${host}/oauth/callback`, scope, state: `st-${randomUUID()}`,
        code_challenge: s256Challenge(verifier), code_challenge_method: 'S256', grant: 'install',
      }).toString();
      const page = await get(`/oauth/authorize?${q}`, c.partner);
      const h = hashes(page);
      const post = h.consent
        ? await form('/api/oauth/authorize', { query: q, decision: 'allow', agree: 'on', consent_hash: h.consent, manifest_sha256: h.sha }, c.partner)
        : null;
      const loc = post?.location ? new URL(post.location) : null;
      return { page, post, verifier, code: loc?.searchParams.get('code') ?? '' };
    };

    // 1. Agents beside a write scope never get as far as consent.
    const bad = await authorize(BAD.host, BAD.id, 'matters:read tasks:write proposals:write');
    const badError = /data-oauth-error="([a-z0-9_]+)"/.exec(bad.page.text)?.[1] ?? null;
    const badInstalls = await count('app_installations', (q) => q.eq('firm_id', firm.G).eq('app_id', BAD.id));
    record(next(), badError === 'manifest_invalid' && /tasks:write/.test(bad.page.text) && !bad.post && badInstalls === 0,
      `error ${badError}; installs ${badInstalls}`);

    // 2. The real one.
    const good = await authorize(HOST, APP_ID, 'matters:read proposals:write');
    const { data: inst } = await service.from('app_installations').select('id, status').eq('firm_id', firm.G).eq('app_id', APP_ID).neq('status', 'removed').maybeSingle();
    const { data: globalRows } = await service.from('agents').select('id, name, autonomy').like('id', `app:${APP_ID}:%`).order('id');
    const { data: firmRows } = await service.from('installation_agents').select('agent_id, autonomy').eq('firm_id', firm.G).order('agent_id');
    record(next(), inst?.status === 'active' && /^lmx_code_/.test(good.code)
      && JSON.stringify((globalRows ?? []).map((r) => [r.id, r.autonomy])) === JSON.stringify([[AGENT, 'propose'], [QUIET, 'propose']])
      && JSON.stringify((firmRows ?? []).map((r) => [r.agent_id, r.autonomy])) === JSON.stringify([[AGENT, 'propose'], [QUIET, 'propose']])
      && /Docket watcher/.test(good.page.text),
      `${good.post ? show(good.post) : 'no post'}; inst ${JSON.stringify(inst)}; agents ${JSON.stringify(globalRows)}; firm ${JSON.stringify(firmRows)}`);
    if (!inst || !good.code) {
      for (const name of AGENT_CHECKS.slice(2)) opts.fail(name, 'the agent app did not install');
      return;
    }

    const aud = `${baseUrl}/api/oauth/token`;
    const now = () => Math.floor(Date.now() / 1000);
    const assertion = () => signCompactJws({ iss: APP_ID, sub: APP_ID, aud, iat: now(), exp: now() + 120, jti: randomUUID() }, keys.privateKey, 'agent-1');
    const tokenReply = await form('/api/oauth/token', {
      grant_type: 'authorization_code', code: good.code, redirect_uri: REDIRECT, code_verifier: good.verifier,
      client_assertion_type: 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer', client_assertion: assertion(),
    });
    const token = (tokenReply.json?.access_token as string) ?? '';
    const file = (body: Record<string, unknown>, auth = token, cookie = '') => json('POST', '/api/v1/proposals', cookie, body, auth);
    const task = (over: Record<string, unknown> = {}) => ({
      kind: 'task', agent: 'docket-watcher', matter_id: rec.m1,
      payload: { name: 'Reply to the comment', due_date: '2026-12-20', assignee_ids: [people.lawyer] },
      reasoning: 'The order of 1 December gives ten days. <script>alert(1)</script>', confidence: 0.8,
      evidence: [{ label: 'Order of 1 December', url: 'https://docket.apps.localtest.me/o/1' }],
      ...over,
    });

    // 3. Control.
    const runsBefore = await runs();
    const first = await file(task({ dedupe_key: 'order-1' }));
    const firstId = Number(first.json?.id ?? 0);
    await new Promise((r) => setTimeout(r, 1500));
    const { data: firstRun } = await service.from('agent_runs').select('agent_id, trigger, triggered_by, status, proposals_created').eq('firm_id', firm.G).order('id', { ascending: false }).limit(1).maybeSingle();
    const { data: filedAudit } = await service.from('audit_log').select('actor_type, performed_by, agent_id, agent_run_id, app_installation_id')
      .eq('firm_id', firm.G).eq('entity_type', 'AgentProposal').eq('action', 'filed').eq('entity_id', String(firstId)).maybeSingle();
    record(next(), tokenReply.status === 200 && first.status === 201 && first.json?.status === 'pending' && first.json?.agent === 'docket-watcher'
      && (await runs()) === runsBefore + 1 && firstRun?.trigger === 'api' && firstRun.triggered_by === inst.id && firstRun.status === 'succeeded'
      && firstRun.proposals_created === 1 && filedAudit?.actor_type === 'agent' && filedAudit.performed_by === null
      && filedAudit.agent_id === AGENT && filedAudit.app_installation_id === inst.id && !!filedAudit.agent_run_id,
      `token ${tokenReply.status}; ${show(first)}; run ${JSON.stringify(firstRun)}; audit ${JSON.stringify(filedAudit)}`);

    // 4. Dedupe.
    const beforeDup = { p: await proposals(), r: await runs() };
    const dup = await file(task({ dedupe_key: 'order-1', payload: { name: 'Something else' } }));
    record(next(), dup.status === 200 && dup.json?.deduplicated === true && Number(dup.json?.id) === firstId
      && (await proposals()) === beforeDup.p && (await runs()) === beforeDup.r,
      `${show(dup)}; proposals ${beforeDup.p} → ${await proposals()}`);

    // 5–8. Refusals that file nothing.
    const refusedBefore = { p: await proposals(), r: await runs() };
    const unknown = await file(task({ agent: 'not-declared' }));
    record(next(), unknown.status === 403 && unknown.json?.code === 'agent_not_permitted'
      && (await proposals()) === refusedBefore.p && (await runs()) === refusedBefore.r, show(unknown));

    const wrongKindForAgent = await file({
      kind: 'deadline_chain', agent: 'quiet', matter_id: rec.m1, dedupe_key: 'quiet-chain',
      payload: { rule_set_id: rec.ruleSet, trigger_date: '2026-12-01' },
    });
    record(next(), wrongKindForAgent.status === 403 && wrongKindForAgent.json?.code === 'agent_not_permitted'
      && (await proposals()) === refusedBefore.p && (await runs()) === refusedBefore.r, show(wrongKindForAgent));

    const quietId = encodeURIComponent(QUIET);
    const byLawyer = await json('PATCH', `/api/apps/installations/${inst.id}/agents/${encodeURIComponent(AGENT)}`, c.lawyer, { autonomy: 'disabled' });
    const lawyerLeft = (await service.from('installation_agents').select('autonomy').eq('agent_id', AGENT).eq('firm_id', firm.G).single()).data;
    const off = await json('PATCH', `/api/apps/installations/${inst.id}/agents/${encodeURIComponent(AGENT)}`, c.admin, { autonomy: 'disabled' });
    const whileOff = await file(task({ dedupe_key: 'while-off' }));
    const paused = await json('PATCH', `/api/apps/installations/${inst.id}/agents/${encodeURIComponent(AGENT)}`, c.admin, { autonomy: 'read_only' });
    const whilePaused = await file(task({ dedupe_key: 'while-paused' }));
    const offRuns = await runs();
    const offProposals = await proposals();
    const back = await json('PATCH', `/api/apps/installations/${inst.id}/agents/${encodeURIComponent(AGENT)}`, c.admin, { autonomy: 'propose' });
    const auto = await json('PATCH', `/api/apps/installations/${inst.id}/agents/${quietId}`, c.admin, { autonomy: 'auto' });
    const { data: switchAudit } = await service.from('audit_log').select('action, actor_type').eq('firm_id', firm.G).eq('entity_type', 'AppAgent');
    record(next(), byLawyer.status === 403 && lawyerLeft?.autonomy === 'propose' && off.status === 200
      && whileOff.status === 403 && whileOff.json?.code === 'agent_not_permitted' && paused.status === 200
      && whilePaused.status === 403 && offRuns === refusedBefore.r && offProposals === refusedBefore.p
      && back.status === 200 && auto.status === 400 && (switchAudit ?? []).length >= 3,
      `lawyer ${show(byLawyer)}; off ${off.status}; while off ${show(whileOff)}; paused ${show(whilePaused)}; back ${back.status}; auto ${auto.status}`);

    const otherFirm = await file(task({ matter_id: rec.mH, dedupe_key: 'other-firm' }));
    const missing = await file(task({ matter_id: 'matter-does-not-exist', dedupe_key: 'missing' }));
    record(next(), otherFirm.status === 404 && otherFirm.json?.code === 'not_found' && missing.status === 404
      && otherFirm.text.replace(/"request_id":"[^"]*"/, '') === missing.text.replace(/"request_id":"[^"]*"/, '')
      && (await proposals()) === refusedBefore.p && (await runs()) === refusedBefore.r,
      `${show(otherFirm)}; ${show(missing)}`);

    const invalid = await file(task({ payload: { due_date: 'soon' } }));
    const wrongKind = await file({ ...task(), kind: 'delete_matter' });
    const noSuchDay = await file(task({ dedupe_key: 'feb-30', payload: { name: 'On no day', due_date: '2026-02-30' } }));
    const noSuchTrigger = await file({
      kind: 'deadline_chain', agent: 'docket-watcher', matter_id: rec.m1, dedupe_key: 'feb-30-chain',
      payload: { rule_set_id: rec.ruleSet, trigger_date: '2026-02-30' },
    });
    record(next(), invalid.status === 400 && invalid.json?.code === 'validation_failed' && wrongKind.status === 400
      && noSuchDay.status === 400 && noSuchDay.json?.code === 'validation_failed'
      && noSuchTrigger.status === 400 && noSuchTrigger.json?.code === 'validation_failed'
      && (await proposals()) === refusedBefore.p && (await runs()) === refusedBefore.r,
      `${show(invalid)}; ${show(wrongKind)}; ${show(noSuchDay)}; ${show(noSuchTrigger)}`);

    const asStaff = await file(task({ dedupe_key: 'staff' }), '', c.lawyer);
    record(next(), asStaff.status === 401 && (await proposals()) === refusedBefore.p, show(asStaff));

    // 10. The ceiling: fill the day, then one more.
    const today = await count('agent_proposals', (q) => q.eq('installation_id', inst.id));
    const filler = Array.from({ length: DEFAULT_PROPOSALS_PER_DAY - today }, (_, n) => ({
      firm_id: firm.G, kind: 'task', matter_id: rec.m2, source: 'app', installation_id: inst.id, agent_id: AGENT,
      payload: { name: `Filler ${n}` }, dedupe_key: `filler-${n}`,
    }));
    const { error: fillError } = await service.from('agent_proposals').insert(filler);
    const capBefore = { p: await proposals(), r: await runs() };
    const over = await file(task({ dedupe_key: 'over-the-ceiling' }));
    const { error: triggerError } = await service.from('agent_proposals').insert({ ...filler[0], dedupe_key: 'past-the-trigger' });
    record(next(), !fillError && over.status === 429 && over.json?.code === 'rate_limited' && triggerError?.code === 'PT429'
      && (await proposals()) === capBefore.p && (await runs()) === capBefore.r,
      `fill ${fillError?.message ?? 'ok'}; ${show(over)}; trigger ${triggerError?.code ?? 'accepted'}`);
    await service.from('agent_proposals').delete().eq('installation_id', inst.id).like('dedupe_key', 'filler-%');

    // The ceiling is the firm's setting (settings.agents.proposalsPerDay),
    // read by the trigger from the row of the firm the suggestion is filed in.
    // Firm H is set to one a day first: it must not reach firm G.
    const settingsOf = async (f: string) => ((await service.from('firms').select('settings').eq('id', f).single()).data?.settings ?? {}) as Record<string, unknown>;
    const setCeiling = async (f: string, n: number | null) => {
      const settings = await settingsOf(f);
      await service.from('firms').update({ settings: { ...settings, agents: n === null ? null : { proposalsPerDay: n } } }).eq('id', f);
    };
    await setCeiling(firm.H, 1);
    const filedNow = await count('agent_proposals', (q) => q.eq('installation_id', inst.id));
    await setCeiling(firm.G, filedNow + 2);
    const lowerBefore = { p: await proposals(), r: await runs() };
    const withinA = await file(task({ dedupe_key: 'ceiling-1', payload: { name: 'Under the firm ceiling 1' } }));
    const withinB = await file(task({ dedupe_key: 'ceiling-2', payload: { name: 'Under the firm ceiling 2' } }));
    const past = await file(task({ dedupe_key: 'ceiling-3', payload: { name: 'Past the firm ceiling' } }));
    const { error: pastTrigger } = await service.from('agent_proposals').insert({
      firm_id: firm.G, kind: 'task', matter_id: rec.m2, source: 'app', installation_id: inst.id, agent_id: AGENT,
      payload: { name: 'Past the trigger' }, dedupe_key: 'ceiling-trigger',
    });
    const lowerAfter = { p: await proposals(), r: await runs() };
    await setCeiling(firm.G, null);
    await setCeiling(firm.H, null);
    record(next(), withinA.status === 201 && withinB.status === 201 && past.status === 429 && past.json?.code === 'rate_limited'
      && pastTrigger?.code === 'PT429' && lowerAfter.p === lowerBefore.p + 2 && lowerAfter.r === lowerBefore.r + 2,
      `${show(withinA)}; ${show(withinB)}; ${show(past)}; trigger ${pastTrigger?.code ?? 'accepted'}; `
      + `filed ${lowerAfter.p - lowerBefore.p}, runs ${lowerAfter.r - lowerBefore.r}`);
    await service.from('agent_proposals').delete().eq('installation_id', inst.id).like('dedupe_key', 'ceiling-%');

    // Two more suggestions to decide: a chain, and a task for the double accept.
    const chain = await file({
      kind: 'deadline_chain', agent: 'docket-watcher', matter_id: rec.m1, dedupe_key: 'chain-1',
      payload: { rule_set_id: rec.ruleSet, trigger_date: '2026-12-01' }, reasoning: 'Summons received on 1 December.',
    });
    const race = await file(task({ dedupe_key: 'race', payload: { name: 'Raced task' } }));
    const edit = await file(task({ dedupe_key: 'edit', payload: { name: 'Draft the motion', due_date: '2026-12-22' } }));
    const dismiss = await file(task({ dedupe_key: 'dismiss', payload: { name: 'Not needed' } }));
    const chainId = Number(chain.json?.id ?? 0);
    const raceId = Number(race.json?.id ?? 0);
    const editId = Number(edit.json?.id ?? 0);
    const dismissId = Number(dismiss.json?.id ?? 0);

    // 11. The app's own list.
    const list = await json('GET', '/api/v1/proposals?status=pending', '', undefined, token);
    const items = (list.json?.data as Record<string, unknown>[] | undefined) ?? [];
    record(next(), list.status === 200 && items.length >= 5 && items.every((p) => p.status === 'pending')
      && !/decided_by|performed_by/.test(list.text),
      `${show(list)}`);

    // 12. The page and the count.
    const page = await get('/dashboard/suggestions', c.lawyer);
    const outsiderPage = await get('/dashboard/suggestions', c.outsider);
    const counts = await json('GET', '/api/me/nav-counts?area=dashboard', c.lawyer);
    const outsiderCounts = await json('GET', '/api/me/nav-counts?area=dashboard', c.outsider);
    const shown = (page.text.match(/data-suggestion-id="/g) ?? []).length;
    record(next(), page.status === 200 && shown >= 5 && page.text.includes('Suggested by an outside app') && page.text.includes(HOST)
      && !page.text.includes('<script>alert(1)</script>') && outsiderPage.status === 200 && !outsiderPage.text.includes('data-suggestion-id=')
      && ((counts.json?.counts as Record<string, number> | undefined)?.['/dashboard/suggestions'] ?? 0) === shown
      && ((outsiderCounts.json?.counts as Record<string, number> | undefined)?.['/dashboard/suggestions'] ?? -1) === 0,
      `page ${page.status} shows ${shown}; outsider ${outsiderPage.status}; counts ${JSON.stringify(counts.json)} / ${JSON.stringify(outsiderCounts.json)}`);

    // 13. People who cannot see it.
    const tasksBefore = await count('tasks', (q) => q.eq('firm_id', firm.G));
    const outsiderAccept = await json('POST', `/api/agent-proposals/${firstId}/accept`, c.outsider, {});
    const outsiderDismiss = await json('POST', `/api/agent-proposals/${firstId}/dismiss`, c.outsider, { reason: 'incorrect' });
    const crossAccept = await json('POST', `/api/agent-proposals/${firstId}/accept`, c.otherPartner, {});
    const stillPending = (await service.from('agent_proposals').select('status, decided_by').eq('id', firstId).single()).data;
    record(next(), outsiderAccept.status === 404 && outsiderDismiss.status === 404 && crossAccept.status === 404
      && stillPending?.status === 'pending' && stillPending.decided_by === null && (await count('tasks', (q) => q.eq('firm_id', firm.G))) === tasksBefore,
      `${show(outsiderAccept)}; ${show(outsiderDismiss)}; ${show(crossAccept)}; ${JSON.stringify(stillPending)}`);

    // 14. What the lawyer could not do directly.
    const chainsBefore = await count('deadline_chains', (q) => q.eq('firm_id', firm.G));
    const direct = await json('POST', '/api/deadlines', c.lawyer, { matterId: rec.m1, ruleSetId: rec.ruleSet, triggerDate: '2026-12-01' });
    const viaAccept = await json('POST', `/api/agent-proposals/${chainId}/accept`, c.lawyer, {});
    const chainRow = (await service.from('agent_proposals').select('status, decided_by, decided_at').eq('id', chainId).single()).data;
    record(next(), chain.status === 201 && direct.status === 403 && viaAccept.status === direct.status && chainRow?.status === 'pending'
      && chainRow.decided_by === null && (await count('deadline_chains', (q) => q.eq('firm_id', firm.G))) === chainsBefore,
      `direct ${show(direct)}; accept ${show(viaAccept)}; ${JSON.stringify(chainRow)}`);

    // 15. Accept, as the lawyer on the matter.
    const accepted = await json('POST', `/api/agent-proposals/${firstId}/accept`, c.lawyer, {});
    await new Promise((r) => setTimeout(r, 1500));
    const createdId = ((accepted.json?.created as { id?: string } | undefined)?.id) ?? '~';
    const { data: made } = await service.from('tasks').select('notion_id, name, matter_id, assignee_ids').eq('notion_id', createdId).maybeSingle();
    const { data: confirmed } = await service.from('agent_proposals').select('status, decided_by, created_task_id').eq('id', firstId).single();
    const { data: humanAudit } = await service.from('audit_log').select('actor_type, performed_by, new_value')
      .eq('firm_id', firm.G).eq('entity_type', 'AgentProposal').eq('entity_id', String(firstId)).eq('action', 'accepted').maybeSingle();
    const { data: taskAudit } = await service.from('audit_log').select('actor_type, performed_by')
      .eq('firm_id', firm.G).eq('entity_type', 'Task').eq('entity_id', createdId).maybeSingle();
    record(next(), accepted.status === 200 && made?.matter_id === rec.m1 && made.name === 'Reply to the comment'
      && confirmed?.status === 'confirmed' && confirmed.decided_by === people.lawyer && confirmed.created_task_id === createdId
      && humanAudit?.actor_type === 'human' && humanAudit.performed_by === people.lawyer
      && String(humanAudit.new_value).includes('Docket watcher') && String(humanAudit.new_value).includes('Agent probe docket watcher')
      && taskAudit?.actor_type === 'human' && taskAudit.performed_by === people.lawyer,
      `${show(accepted)}; task ${JSON.stringify(made)}; row ${JSON.stringify(confirmed)}; audit ${JSON.stringify(humanAudit)} ${JSON.stringify(taskAudit)}`);

    // 16. Twice at once.
    const raceTasksBefore = await count('tasks', (q) => q.eq('firm_id', firm.G).eq('name', 'Raced task'));
    const [r1, r2] = await Promise.all([
      json('POST', `/api/agent-proposals/${raceId}/accept`, c.lawyer, {}),
      json('POST', `/api/agent-proposals/${raceId}/accept`, c.partner, {}),
    ]);
    const raced = await count('tasks', (q) => q.eq('firm_id', firm.G).eq('name', 'Raced task'));
    record(next(), [r1.status, r2.status].sort().join(',') === '200,409' && raced === raceTasksBefore + 1,
      `${r1.status} / ${r2.status}; tasks made ${raced - raceTasksBefore}`);

    // 17. Edit and accept.
    const moved = await json('POST', `/api/agent-proposals/${editId}/accept`, c.lawyer, { edits: { matter_id: rec.m2 } });
    const edited = await json('POST', `/api/agent-proposals/${editId}/accept`, c.lawyer, {
      edits: { name: 'Draft the motion to dismiss', due_date: '2026-12-23', assignee_ids: [people.lawyer] },
    });
    const editedTask = (await service.from('tasks').select('name, due_date, matter_id, assignee_ids')
      .eq('notion_id', ((edited.json?.created as { id?: string } | undefined)?.id) ?? '~').maybeSingle()).data;
    record(next(), moved.status === 400 && edited.status === 200 && editedTask?.name === 'Draft the motion to dismiss'
      && editedTask.due_date === '2026-12-23' && editedTask.matter_id === rec.m1
      && JSON.stringify(editedTask.assignee_ids) === JSON.stringify([people.lawyer]),
      `${show(moved)}; ${show(edited)}; ${JSON.stringify(editedTask)}`);

    const since = encodeURIComponent(new Date(Date.now() - 10 * 60_000).toISOString());
    const later = encodeURIComponent(new Date(Date.now() + 24 * 3600_000).toISOString());
    const afterEdit = await json('GET', `/api/v1/proposals?status=confirmed&updated_since=${since}`, '', undefined, token);
    const notYet = await json('GET', `/api/v1/proposals?updated_since=${later}`, '', undefined, token);
    const editedDto = ((afterEdit.json?.data as Record<string, unknown>[] | undefined) ?? []).find((p) => Number(p.id) === editId);
    record(next(), afterEdit.status === 200 && editedDto?.status === 'confirmed' && typeof editedDto.updated_at === 'string'
      && JSON.stringify(editedDto.payload) === JSON.stringify({ name: 'Draft the motion', due_date: '2026-12-22' })
      && !afterEdit.text.includes('Draft the motion to dismiss')
      && notYet.status === 200 && ((notYet.json?.data as unknown[] | undefined) ?? [1]).length === 0,
      `${afterEdit.status}; ${JSON.stringify(editedDto)}; later ${show(notYet)}`);

    // 18. The partner may start the chain.
    const partnerChain = await json('POST', `/api/agent-proposals/${chainId}/accept`, c.partner, {});
    const { data: chainMade } = await service.from('deadline_chains').select('id, matter_id, rule_set_id').eq('firm_id', firm.G).eq('matter_id', rec.m1).maybeSingle();
    record(next(), partnerChain.status === 200 && chainMade?.rule_set_id === rec.ruleSet, `${show(partnerChain)}; ${JSON.stringify(chainMade)}`);

    // 19. Dismiss.
    const badReason = await json('POST', `/api/agent-proposals/${dismissId}/dismiss`, c.lawyer, { reason: 'bored' });
    const dismissed = await json('POST', `/api/agent-proposals/${dismissId}/dismiss`, c.lawyer, { reason: 'not_applicable' });
    const again = await json('POST', `/api/agent-proposals/${dismissId}/accept`, c.lawyer, {});
    const againFirst = await json('POST', `/api/agent-proposals/${firstId}/dismiss`, c.lawyer, { reason: 'incorrect' });
    const { data: dRow } = await service.from('agent_proposals').select('status, dismiss_reason').eq('id', dismissId).single();
    record(next(), badReason.status === 400 && dismissed.status === 200 && dRow?.status === 'dismissed' && dRow.dismiss_reason === 'not_applicable'
      && again.status === 409 && againFirst.status === 409,
      `${show(badReason)}; ${show(dismissed)}; again ${again.status}; first again ${againFirst.status}`);

    // 20. The filer hears, and only the filer.
    await new Promise((r) => setTimeout(r, 1000));
    const { data: events } = await service.from('app_events').select('type, installation_id, resource_id, changed, actor_type')
      .eq('firm_id', firm.G).eq('type', 'proposal.decided');
    const decidedIds = (events ?? []).map((e) => e.resource_id).sort();
    const expected = [firstId, raceId, editId, chainId, dismissId].map(String).sort();
    record(next(), JSON.stringify(decidedIds) === JSON.stringify(expected)
      && (events ?? []).every((e) => e.installation_id === inst.id && e.actor_type === 'human' && !JSON.stringify(e).includes(people.lawyer ?? '~')),
      JSON.stringify(events));

    // 21. Uninstall.
    const waiting = await file(task({ dedupe_key: 'left-waiting', payload: { name: 'Left waiting' } }));
    const removed = await json('POST', `/api/apps/${APP_ID}/uninstall`, c.partner, { confirm: true });
    const { data: afterAgents } = await service.from('installation_agents').select('autonomy').eq('firm_id', firm.G);
    const lapsed = await json('POST', `/api/agent-proposals/${Number(waiting.json?.id ?? 0)}/accept`, c.lawyer, {});
    const afterCall = await file(task({ dedupe_key: 'after-uninstall' }));
    record(next(), waiting.status === 201 && removed.status === 200 && (afterAgents ?? []).length === 2
      && (afterAgents ?? []).every((a) => a.autonomy === 'disabled') && lapsed.status === 409 && afterCall.status === 401,
      `${show(removed)}; agents ${JSON.stringify(afterAgents)}; accept ${show(lapsed)}; call ${afterCall.status}`);
  } finally {
    await new Promise<void>((r) => server.close(() => r()));
    await teardownAgents(service);
  }
}
