import './load-env';
import './probe-websocket';
import { createClient } from '@supabase/supabase-js';
import { createServerClient } from '@supabase/ssr';
import { probeFetch } from './probe-fetch';
import { mintId } from '../lib/ids';
import { installForProbe, installPracticeAreasForProbe } from './probe-install';
import { createApiAppForProbe, removeServiceAccountsForProbe, signInAsServiceAccount } from './probe-api';
import { mintSessionFor } from '../lib/auth/mint-session';
import { endpoints } from '../lib/api/v1/endpoints';
import type { EndpointDefinition } from '../lib/api/v1/endpoint';
import { addDays, manilaDayStart, manilaToday } from '../lib/dates';
import type { Scope } from '../lib/apps/scopes';
import { encodeCursor } from '../lib/api/v1/paging';
import { taskSchema } from '../lib/api/v1/dto/tasks';
import { checkInternalSpec, internalConsentDocument } from '../lib/apps/internal';
import { consentHash as hashConsent } from '../lib/apps/consent-hash';
import { firmStoragePath } from '../lib/tenancy/service-db';
import { OAUTH_CHECKS, runOauthProbe, teardownOauth } from './apps-probe-oauth';
import { PANEL_CHECKS, runPanelProbe, teardownPanels } from './apps-probe-panels';
import { AGENT_CHECKS, runAgentProbe, teardownAgents } from './apps-probe-agents';
import { CATALOG_CHECKS, runCatalogProbe, teardownCatalog } from './apps-probe-catalog';

/**
 * Apps and installs, through the real handlers (RFC 0001 phase 0b).
 *
 * Who may install, request, approve, decline, withdraw and remove an app is
 * one pure rule (lib/apps/install-rule.ts), unit-tested as a matrix. This
 * probe proves the routes ask it, that apply_app_change is what writes, and
 * that a refusal wrote nothing:
 *
 *   firm P — partner, admin, lawyer, finance, super_user, and a portal client
 *   firm S — lawyer and admin, no partner (a solo practice)
 *   firm R — the practice areas (phase 0c): a partner and a liaison officer,
 *            provisioned with all six areas installed, the Client Portal on,
 *            and a client whose matter covers a company shown in the portal
 *
 * Then the public API (phase 1b), through the real handlers: an internal app
 * and its keys made through the routes, and the matrix of reads, writes,
 * scopes, firms, hosts, paging, rate limits, downloads and audit as the app —
 * ending on no response carrying a session JWT. The Tasks app's own routes
 * and /api/v1/tasks share lib/core/tasks (phase 1d): a task made either way
 * reads back alike, each audited as whoever made it.
 *
 * Then connected apps (phase 2a, scripts/apps-probe-oauth.ts): a manifest
 * from a fixture publisher, the authorize page's refusals, an admin's request
 * and a partner's approval, the token endpoint's PKCE, client-assertion and
 * reuse checks, rotation, revocation, a widened manifest, a person's own grant
 * and uninstall. That half needs the dev server started with
 * PROBE_MANIFEST_ORIGIN (see that file).
 *
 * Then panels and actions (phase 2b, scripts/apps-probe-panels.ts): two apps
 * with panels, the record page's frame and CSP, the signed context, its
 * exchange for a read-only token held to one record, and its refusals.
 *
 * Then agent apps (phase 2c, scripts/apps-probe-agents.ts): an app with
 * agents filing suggestions through /api/v1/proposals, the firm's switch for
 * each agent, the ceiling, and people accepting and dismissing them on the
 * Suggestions screen, each as themselves.
 *
 * Then the catalog (phase 3, scripts/apps-probe-catalog.ts): a catalog signed
 * with a key the probe pins, refused when a byte is flipped, its sequence goes
 * back or it has expired; installs held to the listed digest; installs by
 * address switched off; a revocation suspending an install on the next sync;
 * and a content pack added as the firm's rule sets, refused whole when the
 * firm holds one of its ids.
 *
 * Every deny sends a body that would have worked — the real consent hash —
 * so a missing guard would really install the app. The sweep ends by counting
 * every switch, installation and consent row, which only the controls may have
 * changed.
 *
 * Needs a dev server (`npm run dev`, or PROBE_BASE_URL). Without one the live
 * checks SKIP loudly; --require-live turns that into a failure.
 *
 * Usage:
 *   npx tsx scripts/apps-probe.ts [--require-live]
 */

const URL_ = process.env.SUPABASE_URL!;
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY!;
const ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!;
const BASE_URL = process.env.PROBE_BASE_URL ?? 'http://localhost:3000';
const PW = 'Apps-' + Math.random().toString(36).slice(2) + 'A1!';
const PREFIX = 'apps-probe-';
const SLUGS = { P: `${PREFIX}p`, S: `${PREFIX}s`, R: `${PREFIX}r` };
const FEATURES = ['drafting', 'red_team', 'ai_search', 'push', 'portal', 'api_access'] as const;
const BLOCK_REASON = 'apps-probe: temporary block';
const BLOCKED_APPS = ['push', 'red-team'];
const PORTAL_APP = 'client-portal';
const PORTAL_CLIENT = `${PREFIX}client@lumilex.test`;
const STALE_HASH = `sha256:${'0'.repeat(64)}`;

const service = createClient(URL_, SERVICE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });

type Check = { name: string; pass: boolean; skipped?: boolean; detail: string };
const checks: Check[] = [];
function record(name: string, pass: boolean, detail: string) {
  checks.push({ name, pass, detail });
  console.log(`${pass ? '  PASS' : '✗ FAIL'}  ${name}${pass ? '' : `  — ${detail}`}`);
}
function skip(name: string, why: string) {
  checks.push({ name, pass: true, skipped: true, detail: why });
  console.log(`  SKIP  ${name}  — ${why}`);
}

// ── Fixtures ───────────────────────────────────────────────────────

const PERSONAS = {
  partner: { firm: 'P', role: 'partner' },
  admin: { firm: 'P', role: 'admin' },
  lawyer: { firm: 'P', role: 'lawyer' },
  finance: { firm: 'P', role: 'finance' },
  superUser: { firm: 'P', role: 'super_user' },
  soloLawyer: { firm: 'S', role: 'lawyer' },
  soloAdmin: { firm: 'S', role: 'admin' },
  areaPartner: { firm: 'R', role: 'partner' },
  areaLiaison: { firm: 'R', role: 'liaison_officer' },
} as const;
type PersonaKey = keyof typeof PERSONAS;
const email = (key: PersonaKey) => `${PREFIX}${key.toLowerCase()}@lumilex.test`;

const firmIds: Record<'P' | 'S' | 'R', string> = { P: '', S: '', R: '' };
const areaFixture = { clientId: '', matterId: '', companyId: '', liaisonPersonId: '', partnerPersonId: '' };

async function ensureAuthUser(address: string): Promise<string> {
  const { data, error } = await service.auth.admin.createUser({ email: address, password: PW, email_confirm: true });
  if (!error) return data.user.id;
  const { data: list } = await service.auth.admin.listUsers({ perPage: 1000 });
  const found = list?.users.find((u) => u.email === address);
  if (!found) throw new Error(`auth user create failed for ${address}: ${error.message}`);
  await service.auth.admin.updateUserById(found.id, { password: PW });
  return found.id;
}

async function insertOrThrow(table: string, row: Record<string, unknown>) {
  const { error } = await service.from(table).insert(row);
  if (error) throw new Error(`fixture insert into ${table} failed: ${error.message}`);
}

async function provision(): Promise<void> {
  for (const which of ['P', 'S'] as const) {
    const { data, error } = await service
      .from('firms')
      .insert({
        slug: SLUGS[which], name: `Apps Probe Firm ${which}`, short_name: `AP${which}`,
        settings: { features: Object.fromEntries(FEATURES.map((f) => [f, true])) },
      })
      .select('id')
      .single();
    if (error) throw new Error(`firm insert failed: ${error.message}`);
    firmIds[which] = data.id as string;
    for (const feature of FEATURES) {
      await insertOrThrow('firm_integrations', { firm_id: data.id, feature, enabled: false, config: {} });
    }
  }
  await provisionAreas();
  for (const [key, p] of Object.entries(PERSONAS) as [PersonaKey, (typeof PERSONAS)[PersonaKey]][]) {
    const authUserId = await ensureAuthUser(email(key));
    const personId = mintId('user');
    await insertOrThrow('team', {
      notion_id: personId, person_id: personId, name: `Apps Probe ${key}`, email: email(key),
      role: p.role, active: true, auth_user_id: authUserId, firm_id: firmIds[p.firm],
    });
    if (key === 'areaLiaison') areaFixture.liaisonPersonId = personId;
    if (key === 'areaPartner') areaFixture.partnerPersonId = personId;
  }
  await provisionAreaRecords();
  const clientId = mintId('client');
  await insertOrThrow('clients', { notion_id: clientId, name: 'Apps Probe Client', firm_id: firmIds.P });
  await insertOrThrow('client_users', {
    auth_user_id: await ensureAuthUser(PORTAL_CLIENT), client_id: clientId, email: PORTAL_CLIENT,
    name: 'Apps Probe Client', active: true, firm_id: firmIds.P,
  });
}

/** Firm R: every practice area installed as provisioning installs it, the portal on, one company in it. */
async function provisionAreas(): Promise<void> {
  const { data, error } = await service
    .from('firms')
    .insert({ slug: SLUGS.R, name: 'Apps Probe Firm R', short_name: 'APR', settings: { features: { portal: true } } })
    .select('id')
    .single();
  if (error) throw new Error(`firm R insert failed: ${error.message}`);
  firmIds.R = data.id as string;
  await insertOrThrow('firm_integrations', { firm_id: firmIds.R, feature: 'portal', enabled: false, config: {} });
  await installForProbe(service, firmIds.R, 'portal', 'apps-probe');
  await installPracticeAreasForProbe(service, firmIds.R, 'apps-probe');
}

/** Firm R's client, its retainer and the company the retainer covers, shown in the portal. */
async function provisionAreaRecords(): Promise<void> {
  areaFixture.clientId = mintId('client');
  areaFixture.matterId = mintId('matter');
  await insertOrThrow('clients', { notion_id: areaFixture.clientId, name: 'Apps Probe Area Client', firm_id: firmIds.R });
  await insertOrThrow('matters', {
    notion_id: areaFixture.matterId, name: 'Apps Probe Retainer', client_id: areaFixture.clientId,
    client_name: 'Apps Probe Area Client', team_person_ids: [areaFixture.partnerPersonId], firm_id: firmIds.R,
  });
  const { data: company, error: companyErr } = await service
    .from('corporations')
    .insert({ approved_name: 'Apps Probe Holdings, Inc.', portal_visible: true, firm_id: firmIds.R })
    .select('id')
    .single();
  if (companyErr) throw new Error(`corporation fixture failed: ${companyErr.message}`);
  areaFixture.companyId = company.id as string;
  await insertOrThrow('matter_subjects', {
    matter_id: areaFixture.matterId, subject_id: areaFixture.companyId, scope: 'retainer', firm_id: firmIds.R,
  });
}

async function teardown(): Promise<void> {
  const { data: firms } = await service.from('firms').select('id').in('slug', Object.values(SLUGS));
  const ids = (firms ?? []).map((f) => f.id as string);
  await removeServiceAccountsForProbe(service, ids);
  if (ids.length > 0) {
    await service.from('firm_domains').delete().in('firm_id', ids);
    // The install tables and the append-only consent trail go with the firm's
    // cascade. Audit rows and notifications are written after each response
    // (lib/audit.ts defers with after()), so a late one can land between the
    // sweep and the firms delete: sweep again and retry.
    let lastError = '';
    for (let attempt = 0; attempt < 5; attempt += 1) {
      for (const table of [
        'notifications', 'audit_log', 'team', 'firm_integrations', 'client_users',
        'chat_channels', 'corporations', 'invoices', 'dtr', 'hearings', 'meetings', 'deliverables',
        'files', 'tasks', 'matters', 'clients',
      ]) {
        const { error } = await service.from(table).delete().in('firm_id', ids);
        if (error) throw new Error(`teardown of ${table} failed: ${error.message}`);
      }
      const { error } = await service.from('firms').delete().in('id', ids);
      if (!error) { lastError = ''; break; }
      lastError = error.message;
      await new Promise((r) => setTimeout(r, 1000));
    }
    if (lastError) throw new Error(`teardown of firms failed: ${lastError}`);
  }
  await service.from('platform_app_policy').delete().in('app_id', [...BLOCKED_APPS, PORTAL_APP]).eq('reason', BLOCK_REASON);
  const { data: list } = await service.auth.admin.listUsers({ perPage: 1000 });
  for (const u of list?.users ?? []) {
    if (u.email?.startsWith(PREFIX) && u.email.endsWith('@lumilex.test')) await service.auth.admin.deleteUser(u.id);
  }
}

// ── HTTP ───────────────────────────────────────────────────────────

async function sessionCookie(address: string): Promise<string> {
  const jar = new Map<string, string>();
  const client = createServerClient(URL_, ANON_KEY, {
    cookies: {
      getAll: () => [...jar].map(([name, value]) => ({ name, value })),
      setAll: (list) => { for (const c of list) jar.set(c.name, c.value); },
    },
  });
  const { error } = await client.auth.signInWithPassword({ email: address, password: PW });
  if (error) throw new Error(`sign-in failed for ${address}: ${error.message}`);
  return [...jar].map(([n, v]) => `${n}=${encodeURIComponent(v)}`).join('; ');
}

/** `text` is cut short for a log line; `full` and `headers` are the whole answer, for the scans. */
type Reply = { status: number; json: Record<string, unknown> | null; text: string; full: string; headers: Headers };

async function send(method: string, path: string, cookie: string, body?: unknown): Promise<Reply> {
  const res = await probeFetch(`${BASE_URL}${path}`, {
    method,
    redirect: 'manual',
    headers: { cookie, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let json: Record<string, unknown> | null = null;
  try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { status: res.status, json, text: text.slice(0, 200), full: text, headers: res.headers };
}

async function serverIsUp(): Promise<boolean> {
  try {
    const res = await probeFetch(`${BASE_URL}/login`, { redirect: 'manual' });
    return res.status < 500;
  } catch {
    return false;
  }
}

const show = (r: Reply) => `HTTP ${r.status} — ${r.text}`;

// ── The matrix ─────────────────────────────────────────────────────

const LIVE_CHECKS = [
  'a partner installs Drafting Studio: 200, the switch on, one consent row',
  'an admin cannot install: 403 partner_approval_required',
  'an admin asks a partner instead: 201',
  'super_user cannot approve: 403 identity_required',
  'control: the partner approves: 200',
  'a lawyer in a firm with a partner cannot install: 403',
  'a lawyer in a firm with no active partner installs: 200',
  'a stale consent hash is refused: 409 consent_stale',
  'two partners approving at once make one approval',
  'another firm’s admin cannot reach this firm’s request: 404',
  'control: the requester withdraws their own request: 200',
  'an operator-blocked app cannot be installed: 403 blocked_by_operator',
  'a blocked app can still be removed: 200',
  'a partner installing while an admin’s request waits supersedes it, and the install names no request',
  'control: a portal client reaches /api/portal while the Client Portal is installed',
  'the portal refuses its client while the operator blocks the Client Portal',
  'finance cannot remove an app: 403',
  'a cookie-less request is refused',
  'after the sweep, only the controls changed a switch',
  'after the sweep, only the controls changed an installation',
  'after the sweep, only the controls wrote consent rows',
  'every switch that is on is an installation, and every installation is on',
  'an install lands in the firm’s audit log',
];

/** The practice areas (phase 0c): a page and an API route of each, read and written. */
const AREAS = [
  { app: 'cases', page: '/dashboard/cases', get: null, post: '/api/cases' },
  { app: 'corporate-secretary', page: '/dashboard/corporations', get: '/api/corporation', post: '/api/corporation' },
  { app: 'trademarks', page: '/dashboard/trademarks', get: '/api/trademark/templates', post: '/api/trademark' },
  { app: 'intake', page: '/dashboard/prospects', get: '/api/intakes', post: '/api/intakes' },
  { app: 'library', page: '/dashboard/library', get: '/api/library/pages', post: '/api/library/pages' },
  { app: 'liaison', page: '/dashboard/liaison-schedule', get: '/api/liaison-tasks', post: '/api/liaison-tasks' },
] as const;

const AREA_CHECKS = [
  'control: a case written before the Cases area is removed: 201',
  'Liaison cannot be removed while a liaison officer is active: 403 has_holders',
  ...AREAS.flatMap((a) => [
    `${a.app}: control — its page and API answer while installed`,
    `${a.app}: a partner removes it — 200`,
    `${a.app}: removed, its page is not found`,
    `${a.app}: removed, its API answers 404 app_not_installed on read and write`,
    `${a.app}: a partner puts it back — 200, and its page and API answer again`,
  ]),
  'the case written before is there after Cases comes back',
  'nothing the removed areas’ APIs were sent was written',
  'a client report cannot be emailed before a partner grants it — 403 disclosure_not_granted',
  'a partner grants the client-report email: 200',
  'control: once granted, the send passes the gate',
  'control: the portal preview shows the client’s companies while Corporate Secretary is installed',
  'with Corporate Secretary removed, the portal preview shows no companies',
];

async function consentHash(appId: string, cookie: string): Promise<string> {
  const r = await send('GET', `/api/apps/${appId}/consent`, cookie);
  return (r.json?.consentHash as string) ?? '';
}

async function live(): Promise<void> {
  const c = Object.fromEntries(
    await Promise.all((Object.keys(PERSONAS) as PersonaKey[]).map(async (k) => [k, await sessionCookie(email(k))])),
  ) as Record<PersonaKey, string>;
  let i = 0;
  const next = () => LIVE_CHECKS[i++];

  const draftingHash = await consentHash('drafting', c.partner);
  const installed = await send('POST', '/api/apps/drafting/install', c.partner, { consentHash: draftingHash });
  const { data: drafting } = await service.from('firm_integrations').select('enabled').eq('firm_id', firmIds.P).eq('feature', 'drafting').single();
  const { data: draftingConsents } = await service.from('app_consents').select('action').eq('firm_id', firmIds.P).eq('app_id', 'drafting');
  record(next(), installed.status === 200 && drafting?.enabled === true && draftingConsents?.length === 1,
    `${show(installed)}; enabled ${drafting?.enabled}; consents ${draftingConsents?.length}`);

  const redHash = await consentHash('red-team', c.admin);
  const adminInstall = await send('POST', '/api/apps/red-team/install', c.admin, { consentHash: redHash });
  record(next(), adminInstall.status === 403 && adminInstall.json?.error === 'partner_approval_required', show(adminInstall));
  const requested = await send('POST', '/api/apps/red-team/requests', c.admin, { consentHash: redHash, note: 'For the appeal' });
  const redRequest = (requested.json?.id as string) ?? '';
  record(next(), requested.status === 201 && !!redRequest, show(requested));

  const suApprove = await send('POST', `/api/apps/requests/${redRequest}/approve`, c.superUser, { consentHash: redHash });
  record(next(), suApprove.status === 403 && suApprove.json?.error === 'identity_required', show(suApprove));
  const approved = await send('POST', `/api/apps/requests/${redRequest}/approve`, c.partner, { consentHash: redHash });
  record(next(), approved.status === 200, show(approved));

  const searchHash = await consentHash('search', c.lawyer);
  const lawyerInstall = await send('POST', '/api/apps/search/install', c.lawyer, { consentHash: searchHash });
  record(next(), lawyerInstall.status === 403 && lawyerInstall.json?.error === 'role_cannot_install', show(lawyerInstall));
  const soloHash = await consentHash('drafting', c.soloLawyer);
  const soloInstall = await send('POST', '/api/apps/drafting/install', c.soloLawyer, { consentHash: soloHash });
  record(next(), soloInstall.status === 200, show(soloInstall));

  const stale = await send('POST', '/api/apps/search/install', c.partner, { consentHash: STALE_HASH });
  record(next(), stale.status === 409 && stale.json?.error === 'consent_stale', show(stale));

  const searchRequest = await send('POST', '/api/apps/search/requests', c.admin, { consentHash: searchHash });
  const searchRequestId = (searchRequest.json?.id as string) ?? '';
  const both = await Promise.all([0, 1].map(() =>
    send('POST', `/api/apps/requests/${searchRequestId}/approve`, c.partner, { consentHash: searchHash })));
  const { data: searchApprovals } = await service.from('app_consents').select('id')
    .eq('firm_id', firmIds.P).eq('request_id', searchRequestId).eq('action', 'approve');
  record(next(), searchRequest.status === 201 && both.filter((r) => r.status === 200).length === 1 && searchApprovals?.length === 1,
    `request ${searchRequest.status}; approves ${both.map((r) => r.status).join(', ')}; approve rows ${searchApprovals?.length}`);

  const pushHash = await consentHash('push', c.admin);
  const pushRequest = await send('POST', '/api/apps/push/requests', c.admin, { consentHash: pushHash });
  const pushRequestId = (pushRequest.json?.id as string) ?? '';
  const otherFirm = await send('POST', `/api/apps/requests/${pushRequestId}/approve`, c.soloAdmin, { consentHash: pushHash });
  const otherFirmLawyer = await send('POST', `/api/apps/requests/${pushRequestId}/approve`, c.soloLawyer, { consentHash: pushHash });
  record(next(), pushRequest.status === 201 && otherFirm.status === 404 && otherFirmLawyer.status === 404,
    `request ${pushRequest.status}; S admin ${otherFirm.status}; S lawyer ${otherFirmLawyer.status}`);
  const withdrawn = await send('DELETE', `/api/apps/requests/${pushRequestId}`, c.admin);
  record(next(), withdrawn.status === 200, show(withdrawn));

  const { data: existingBlocks } = await service.from('platform_app_policy').select('app_id').in('app_id', BLOCKED_APPS);
  if ((existingBlocks ?? []).length > 0) {
    skip(next(), `this instance already has a policy row for ${BLOCKED_APPS.join(' or ')}; not overwriting it`);
    skip(next(), 'see above');
  } else {
    const { error } = await service.from('platform_app_policy').insert(
      BLOCKED_APPS.map((app_id) => ({ app_id, blocked: true, reason: BLOCK_REASON })),
    );
    if (error) throw new Error(`block fixture failed: ${error.message}`);
    try {
      const blockedInstall = await send('POST', '/api/apps/push/install', c.partner, { consentHash: pushHash });
      record(next(), blockedInstall.status === 403 && blockedInstall.json?.error === 'blocked_by_operator', show(blockedInstall));
      const blockedRemove = await send('POST', '/api/apps/red-team/uninstall', c.partner, { confirm: true });
      record(next(), blockedRemove.status === 200, show(blockedRemove));
    } finally {
      await service.from('platform_app_policy').delete().in('app_id', BLOCKED_APPS).eq('reason', BLOCK_REASON);
    }
  }

  const portalHash = await consentHash(PORTAL_APP, c.admin);
  const portalRequest = await send('POST', `/api/apps/${PORTAL_APP}/requests`, c.admin, { consentHash: portalHash });
  const portalRequestId = (portalRequest.json?.id as string) ?? '';
  const portalInstall = await send('POST', `/api/apps/${PORTAL_APP}/install`, c.partner, { consentHash: portalHash });
  const [{ data: portalRequestRow }, { data: portalInstallConsent }] = await Promise.all([
    service.from('app_install_requests').select('status').eq('firm_id', firmIds.P).eq('id', portalRequestId).maybeSingle(),
    service.from('app_consents').select('request_id').eq('firm_id', firmIds.P).eq('app_id', PORTAL_APP).eq('action', 'install'),
  ]);
  record(next(),
    portalRequest.status === 201 && portalInstall.status === 200 && portalRequestRow?.status === 'superseded'
      && portalInstallConsent?.length === 1 && portalInstallConsent[0].request_id === null,
    `request ${portalRequest.status}; install ${show(portalInstall)}; request now ${portalRequestRow?.status}; `
      + `install consent request_id ${JSON.stringify(portalInstallConsent)}`);

  const clientCookie = await sessionCookie(PORTAL_CLIENT);
  const portalControl = await send('POST', '/api/portal/file-sign', clientCookie, { paths: [`${firmIds.P}/apps-probe/none.pdf`] });
  record(next(), portalControl.status === 200, show(portalControl));
  const { data: existingPortalBlock } = await service.from('platform_app_policy').select('app_id').eq('app_id', PORTAL_APP);
  if ((existingPortalBlock ?? []).length > 0) {
    skip(next(), `this instance already has a policy row for ${PORTAL_APP}; not overwriting it`);
  } else {
    const { error } = await service.from('platform_app_policy').insert({ app_id: PORTAL_APP, blocked: true, reason: BLOCK_REASON });
    if (error) throw new Error(`portal block fixture failed: ${error.message}`);
    try {
      const blockedPortal = await send('POST', '/api/portal/file-sign', clientCookie, { paths: [`${firmIds.P}/apps-probe/none.pdf`] });
      record(next(), blockedPortal.status === 401 || (blockedPortal.status >= 300 && blockedPortal.status < 400), show(blockedPortal));
    } finally {
      await service.from('platform_app_policy').delete().eq('app_id', PORTAL_APP).eq('reason', BLOCK_REASON);
    }
  }

  const financeRemove = await send('POST', '/api/apps/drafting/uninstall', c.finance, { confirm: true });
  record(next(), financeRemove.status === 403 && financeRemove.json?.error === 'role_cannot_install', show(financeRemove));

  const anonInstall = await send('POST', '/api/apps/drafting/uninstall', '', { confirm: true });
  record(next(), anonInstall.status >= 300 && anonInstall.status < 500, show(anonInstall));

  // ── Nothing changed but the controls ──
  const expectSwitch: Record<'P' | 'S', Record<string, boolean>> = {
    P: { drafting: true, red_team: false, ai_search: true, push: false, portal: true, api_access: false },
    S: { drafting: true, red_team: false, ai_search: false, push: false, portal: false, api_access: false },
  };
  const expectInstalled: Record<'P' | 'S', string[]> = { P: ['drafting', 'search', PORTAL_APP], S: ['drafting'] };
  const expectConsents: Record<'P' | 'S', string[]> = {
    P: [
      'drafting install', 'red-team request', 'red-team approve', 'red-team uninstall',
      'search request', 'search approve', 'push request', 'push withdraw',
      `${PORTAL_APP} request`, `${PORTAL_APP} install`,
    ],
    S: ['drafting install'],
  };
  const blockRan = (existingBlocks ?? []).length === 0;
  if (!blockRan) {
    expectSwitch.P.red_team = true;
    expectInstalled.P.push('red-team');
    expectConsents.P = expectConsents.P.filter((x) => x !== 'red-team uninstall');
  }

  const switches: string[] = [];
  const installs: string[] = [];
  const consents: string[] = [];
  for (const which of ['P', 'S'] as const) {
    const [{ data: fi }, { data: ai }, { data: ac }] = await Promise.all([
      service.from('firm_integrations').select('feature, enabled').eq('firm_id', firmIds[which]),
      service.from('app_installations').select('app_id').eq('firm_id', firmIds[which]).eq('status', 'active'),
      service.from('app_consents').select('app_id, action').eq('firm_id', firmIds[which]),
    ]);
    for (const r of (fi ?? []) as { feature: string; enabled: boolean }[]) {
      if (expectSwitch[which][r.feature] !== r.enabled) switches.push(`${which} ${r.feature}=${r.enabled}`);
    }
    const got = ((ai ?? []) as { app_id: string }[]).map((r) => r.app_id).sort();
    if (JSON.stringify(got) !== JSON.stringify([...expectInstalled[which]].sort())) installs.push(`${which}: ${got.join(', ')}`);
    const gotConsents = ((ac ?? []) as { app_id: string; action: string }[]).map((r) => `${r.app_id} ${r.action}`).sort();
    if (JSON.stringify(gotConsents) !== JSON.stringify([...expectConsents[which]].sort())) consents.push(`${which}: ${gotConsents.join(', ')}`);
  }
  record(next(), switches.length === 0, switches.join('; '));
  record(next(), installs.length === 0, installs.join('; '));
  record(next(), consents.length === 0, consents.join('; '));

  const drift: string[] = [];
  for (const which of ['P', 'S'] as const) {
    const [{ data: fi }, { data: ai }] = await Promise.all([
      service.from('firm_integrations').select('feature, enabled').eq('firm_id', firmIds[which]),
      service.from('app_installations').select('app_id').eq('firm_id', firmIds[which]).eq('status', 'active'),
    ]);
    const active = new Set(((ai ?? []) as { app_id: string }[]).map((r) => r.app_id));
    const appOf: Record<string, string> = {
      drafting: 'drafting', red_team: 'red-team', ai_search: 'search', push: 'push', portal: PORTAL_APP, api_access: 'developer-api',
    };
    for (const r of (fi ?? []) as { feature: string; enabled: boolean }[]) {
      if (r.enabled !== active.has(appOf[r.feature])) drift.push(`${which} ${r.feature}`);
    }
  }
  record(next(), drift.length === 0, drift.join(', '));

  let audited = false;
  for (let attempt = 0; attempt < 12 && !audited; attempt += 1) {
    const { data } = await service.from('audit_log').select('id')
      .eq('firm_id', firmIds.P).eq('entity_type', 'App').eq('entity_id', 'drafting').eq('action', 'installed');
    audited = (data ?? []).length === 1;
    if (!audited) await new Promise((r) => setTimeout(r, 300));
  }
  record(next(), audited, 'no App/installed audit row for firm P');

  await practiceAreas(c);
  await publicApi(c);
}

async function pageStatus(path: string, cookie: string): Promise<{ status: number; notFound: boolean }> {
  const res = await probeFetch(`${BASE_URL}${path}`, { redirect: 'manual', headers: { cookie } });
  const html = await res.text();
  // A streamed page can commit 200 before a layout below the shell calls
  // notFound(); Next then renders the not-found page with a noindex marker.
  return { status: res.status, notFound: res.status === 404 || (/<meta name="robots" content="noindex"\/?>/.test(html) && /could not be found|404/i.test(html)) };
}

async function practiceAreas(c: Record<PersonaKey, string>): Promise<void> {
  let i = 0;
  const next = () => AREA_CHECKS[i++];
  const partner = c.areaPartner;

  const created = await send('POST', '/api/cases', partner, { workingTitle: 'Apps probe v. Area', matterIds: [] });
  const caseId = (created.json?.id as string) ?? '';
  record(next(), created.status === 201 && !!caseId, show(created));

  const liaisonHash = await consentHash('liaison', partner);
  const held = await send('POST', '/api/apps/liaison/uninstall', partner, { confirm: true });
  record(next(), held.status === 403 && held.json?.error === 'has_holders', show(held));
  await service.from('team').update({ active: false }).eq('person_id', areaFixture.liaisonPersonId);

  const countRows = async () => {
    const counts = await Promise.all(['cases', 'corporations', 'trademarks', 'client_intakes', 'kb_pages', 'liaison_tasks'].map(
      async (t) => (await service.from(t).select('*', { count: 'exact', head: true }).eq('firm_id', firmIds.R)).count ?? 0,
    ));
    return counts.join(',');
  };

  let before = '';
  for (const area of AREAS) {
    const hash = area.app === 'liaison' ? liaisonHash : await consentHash(area.app, partner);
    const page = await pageStatus(area.page, partner);
    const read = area.get ? await send('GET', area.get, partner) : null;
    record(next(), page.status === 200 && !page.notFound && (!read || read.status === 200),
      `page ${page.status}${page.notFound ? ' (not found)' : ''}; api ${read ? show(read) : 'n/a'}`);

    const removed = await send('POST', `/api/apps/${area.app}/uninstall`, partner, { confirm: true });
    record(next(), removed.status === 200, show(removed));

    const gone = await pageStatus(area.page, partner);
    record(next(), gone.notFound, `page ${gone.status}`);

    if (!before) before = await countRows();
    const getGone = area.get ? await send('GET', area.get, partner) : null;
    const postGone = await send('POST', area.post, partner,
      area.app === 'cases' ? { workingTitle: 'Should not land', matterIds: [] } : { name: 'Should not land' });
    const refused = (r: Reply | null) => !r || (r.status === 404 && r.json?.error === 'app_not_installed');
    record(next(), refused(getGone) && refused(postGone),
      `get ${getGone ? show(getGone) : 'n/a'}; post ${show(postGone)}`);

    const back = await send('POST', `/api/apps/${area.app}/install`, partner, { consentHash: hash });
    const pageBack = await pageStatus(area.page, partner);
    const readBack = area.get ? await send('GET', area.get, partner) : null;
    record(next(), back.status === 200 && pageBack.status === 200 && !pageBack.notFound && (!readBack || readBack.status === 200),
      `install ${show(back)}; page ${pageBack.status}; api ${readBack ? readBack.status : 'n/a'}`);
  }

  const caseBack = await pageStatus(`/dashboard/cases/${caseId}`, partner);
  record(next(), !!caseId && caseBack.status === 200 && !caseBack.notFound, `page ${caseBack.status}`);
  const after = await countRows();
  record(next(), after === before, `rows before ${before}; after ${after}`);

  const reportBody = { to: ['client@example.test'], cc: [], subject: 'Report', message: 'Report', annexes: [] };
  const fakeMark = '00000000-0000-4000-8000-000000000000';
  const ungranted = await send('POST', `/api/trademark/${fakeMark}/client-report/send`, partner, reportBody);
  record(next(), ungranted.status === 403 && ungranted.json?.error === 'disclosure_not_granted', show(ungranted));
  const tmHash = await consentHash('trademarks', partner);
  const granted = await send('POST', '/api/apps/trademarks/disclosures/resend-client-report', partner, { consentHash: tmHash });
  record(next(), granted.status === 200, show(granted));
  // No mark and no mail key on a probe run: anything but the gate's refusal is past the gate.
  const passed = await send('POST', `/api/trademark/${fakeMark}/client-report/send`, partner, reportBody);
  record(next(), passed.json?.error !== 'disclosure_not_granted' && passed.json?.error !== 'app_not_installed', show(passed));

  const preview = `/client-portal-preview/${areaFixture.clientId}`;
  const companiesLink = `${preview}/companies`;
  const shown = await probeFetch(`${BASE_URL}${preview}`, { redirect: 'manual', headers: { cookie: partner } });
  const shownHtml = await shown.text();
  record(next(), shown.status === 200 && shownHtml.includes(companiesLink), `HTTP ${shown.status}; companies link ${shownHtml.includes(companiesLink)}`);
  const csHash = await consentHash('corporate-secretary', partner);
  await send('POST', '/api/apps/corporate-secretary/uninstall', partner, { confirm: true });
  try {
    const hidden = await probeFetch(`${BASE_URL}${preview}`, { redirect: 'manual', headers: { cookie: partner } });
    const hiddenHtml = await hidden.text();
    record(next(), hidden.status === 200 && !hiddenHtml.includes(companiesLink), `HTTP ${hidden.status}; companies link ${hiddenHtml.includes(companiesLink)}`);
  } finally {
    await send('POST', '/api/apps/corporate-secretary/install', partner, { consentHash: csHash });
  }
}

// ── The public API (RFC 0001 phase 1b) ────────────────────────────

/** The `{id}` reads beyond matters and tasks, each against a record of A and one of B. */
const ID_ENDPOINTS = ['clients', 'deliverables', 'subjects', 'files', 'invoices'] as const;
const LIST_ENDPOINTS = ['matters', 'clients', 'deliverables', 'subjects', 'files', 'invoices', 'time-entries', 'people'] as const;

/** Every read scope, for the app that walks the read matrix. */
const READ_SCOPES: Scope[] = [
  'clients:read', 'matters:read', 'subjects:read', 'deliverables:read', 'tasks:read', 'calendar:read',
  'files:read', 'files:write', 'time:read', 'invoices:read', 'people:read',
];

/** A per-minute check needs the whole of one minute: start it near the top of one. */
async function nearMinuteStart(): Promise<void> {
  const s = new Date().getSeconds();
  if (s > 40) await new Promise((r) => setTimeout(r, (61 - s) * 1000));
}

const API_CHECKS = [
  'a partner installs the Developer API (200)',
  'a partner creates an internal app: 201, installed, with a service account',
  'an admin’s internal app is a request, and asking it for a key is refused: 403',
  'a partner makes a key: 201, shown once, stored only as its hash',
  'control: A’s key reads A’s matter',
  'A’s key cannot read B’s matter: 404',
  'control: A’s key lists A’s tasks',
  'A’s key cannot read B’s task: 404',
  'the meta endpoint names the key’s own firm (200)',
  ...ID_ENDPOINTS.flatMap((e) => [`control: A’s key reads A’s ${e} record`, `A’s key cannot read B’s ${e} record: 404`]),
  ...LIST_ENDPOINTS.map((e) => `${e}: 200, A’s row listed and none of B’s`),
  'calendar-items: A’s hearing, meeting and deadline in the window, none of B’s',
  'calendar-items over more than 31 days is refused: 400',
  'people never carries a salary',
  'subjects of a removed practice area answer 404 app_not_installed, list and record',
  'a cursor of the wrong type on an integer-keyed list is refused: 400, not 500',
  'control: an upload through the API lands a file on A’s matter (201)',
  'a key without tasks:write cannot create a task: 403 scope_missing',
  'control: A’s key creates a task on A’s matter: 201',
  'the same Idempotency-Key with a different body is refused: 409 idempotency_conflict',
  'two concurrent requests under one Idempotency-Key write once',
  'A’s key cannot create a task on B’s matter: 404',
  'A’s key changes its task: 200',
  'every write is in the audit log as the app',
  'parity: a task made in the Tasks app and one made through the API read back alike from /api/v1/tasks/{id}',
  'parity: marking it done in the Tasks app reads back done through the API',
  'parity: the Tasks app’s writes are audited as the person, the API’s as the app',
  'the Tasks app holds the assignee rule: a lawyer neither on the matter nor assigned is refused (403), and once assigned may mark it done (200)',
  'the Tasks page, read through lib/core, lists a task assigned to a lawyer off its matter’s team and opens it, and lists no task on that matter not assigned to them',
  'a task with no matter is closed through the Tasks app by a partner not assigned to it and reopened by its finance assignee (200 each, the row changed), and a lawyer not assigned is refused with the row unchanged',
  'a revoked key is refused: 401 token_revoked',
  'an expired key is refused: 401 token_expired',
  'a key of a suspended installation is refused: 403 app_suspended',
  'a key whose scope the firm narrowed away is refused: 403 scope_not_granted',
  'narrowing the scopes keeps the webhook host, and re-widening against the shown document succeeds',
  'a narrowing computed from a stale grant is refused (PT409), and a narrowing never adds a scope',
  'a key on another firm’s address is refused: 421',
  'the same key on a staff route is not a session',
  'a cookie without a key is refused on /api/v1: 401',
  'a service account’s own session is refused by every staff route',
  'paging walks every task exactly once',
  'limit=201 is refused: 400',
  'the call over the minute’s limit is refused: 429 with Retry-After',
  'the call over the firm’s per-minute ceiling, across two keys, is refused: 429',
  'a document the key cannot read is not found, and nothing is signed: 404',
  'control: a document of A’s own downloads by a short-lived link (302)',
  'the download is in the audit log as the app (files.downloaded)',
  'the download over the content ceiling is refused: 429',
  'an internal app’s key never files or lists suggestions: 403 scope_missing, and nothing is filed',
  'a removed internal app’s keys stop working (401)',
  'a removed app’s account is banned, its cached session gone, and no new session can be minted',
  'no response carries a session JWT (a download link’s one-object signature is told apart)',
  'every endpoint in the registry was called',
];

const HOOK_CHECKS = [
  'webhooks: a partner creates an internal app that may manage webhooks on localtest.me, with a key (201)',
  'webhooks: a lawyer in a partnered firm can neither list nor add an app’s webhooks (403)',
  'webhooks: every URL outside the consent is refused through /api/v1 (422 webhook_not_allowed)',
  'webhooks: the same URLs are refused on the app’s page (422)',
  'webhooks: an event the firm did not approve is refused (422)',
  'control: the app adds an endpoint on a host it was approved for (201), a whsec_ secret shown once and stored sealed',
  'control: a partner adds one on the app’s page: 201',
  'webhooks: event-types says which events this app may receive',
  'webhooks: the app lists its own endpoints, and B’s key does not see them',
  'webhooks: a name that resolves to a private address ends blocked_target',
  'webhooks: a new secret keeps the old one signing for a day',
  'webhooks: the delivery log shows the ping, and redelivery queues it again under the same id',
  'webhooks: a lawyer in a partnered firm is refused every other staff webhook route — change, remove, new secret, test, log, redelivery (403)',
  'webhooks: another firm’s admin naming this firm’s app gets 404 from every one of them',
  'webhooks: nothing those refusals were sent changed — the endpoint still on, its secret the same, no new delivery, the ping untouched',
  'control: a partner sends a test, reads the log and queues the ping again on the app’s page (200)',
  'webhooks: the pull feed lists A’s new task, and B’s feed and endpoints never get it',
  'webhooks: a lawyer-level app’s pull feed and delivery log say nothing of a task on a matter it is not on, while the admin-level app’s feed lists it',
  'webhooks: B’s key cannot change or remove A’s endpoint (404)',
  'webhooks: switching an endpoint off and on, and changing it (200)',
  'webhooks: removing an endpoint takes its delivery log with it',
  'webhooks: every endpoint change made through the API is in the audit log as the app, the test ping included',
];

const JWT = /eyJ[A-Za-z0-9_-]{10,}\.(eyJ[A-Za-z0-9_-]*)\.?[A-Za-z0-9_-]*/g;

/**
 * Whether a response carries a JWT that is a session: anything with a
 * subject or a role could be taken to PostgREST. A storage link's signature is
 * a JWT too — one object, one minute, `url` and nothing else — and is what a
 * download is meant to hand out, so it is decoded and told apart rather than
 * excused by where it appears.
 */
function sessionJwts(text: string): string[] {
  const found: string[] = [];
  for (const m of text.matchAll(JWT)) {
    let claims: Record<string, unknown> = {};
    try { claims = JSON.parse(Buffer.from(m[1], 'base64url').toString('utf8')); } catch { /* unreadable: count it */ }
    const keys = Object.keys(claims);
    if (keys.length === 0 || ['sub', 'role', 'session_id', 'aal', 'aud'].some((k) => k in claims)) found.push(m[0].slice(0, 40));
  }
  return found;
}

async function publicApi(c: Record<PersonaKey, string>): Promise<void> {
  let i = 0;
  const next = () => API_CHECKS[i++];
  const seen: string[] = [];
  const called: string[] = [];
  const call = async (
    method: string, path: string, key: string | null, body?: unknown, headers: Record<string, string> = {}, base = BASE_URL,
  ): Promise<Reply & { headers: Headers }> => {
    const res = await probeFetch(`${base}${path}`, {
      method,
      redirect: 'manual',
      headers: {
        ...(key ? { Authorization: `Bearer ${key}` } : {}),
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...headers,
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const text = await res.text();
    seen.push(text, JSON.stringify([...res.headers]));
    called.push(`${method} ${path.split('?')[0]}`);
    let json: Record<string, unknown> | null = null;
    try { json = JSON.parse(text); } catch { /* not JSON */ }
    return { status: res.status, json, text: text.slice(0, 200), full: text, headers: res.headers };
  };
  const tracked = async (method: string, path: string, cookie: string, body?: unknown) => {
    const r = await send(method, path, cookie, body);
    seen.push(r.full, JSON.stringify([...r.headers]));
    return r;
  };

  // ── Install and create, through the routes ──
  const apiHash = await consentHash('developer-api', c.partner);
  const installed = await tracked('POST', '/api/apps/developer-api/install', c.partner, { consentHash: apiHash });
  record(next(), installed.status === 200, show(installed));

  const spec = checkInternalSpec({
    name: 'Apps probe sync', role: 'admin', disclosure: 'A probe of the public API on the test instance',
    scopes: ['matters:read', 'tasks:read', 'tasks:write', 'files:read', 'files:content'],
    webhookHosts: ['hooks.probe.example'],
  });
  if (!spec.ok) throw new Error(spec.problems.join());
  const hash = hashConsent(internalConsentDocument(spec.spec));
  const created = await tracked('POST', '/api/apps/internal', c.partner, { ...spec.spec, consentHash: hash });
  const appId = (created.json?.appId as string) ?? '';
  const { data: inst } = await service.from('app_installations')
    .select('id, status, service_account_id, granted_scopes').eq('firm_id', firmIds.P).eq('app_id', appId).maybeSingle();
  record(next(), created.status === 201 && created.json?.effect === 'install' && inst?.status === 'active' && !!inst?.service_account_id,
    `${show(created)}; installation ${JSON.stringify(inst)}`);
  const installationId = (inst?.id as string) ?? '';

  const asked = await tracked('POST', '/api/apps/internal', c.admin, { ...spec.spec, name: 'Admin probe app', consentHash: hashConsent(internalConsentDocument({ ...spec.spec, name: 'Admin probe app' })) });
  const askedKey = await tracked('POST', `/api/apps/installations/${asked.json?.id as string}/keys`, c.admin, { name: 'x', expiresInDays: 30 });
  record(next(), asked.status === 201 && asked.json?.effect === 'request' && askedKey.status === 403,
    `create ${show(asked)}; key ${show(askedKey)}`);

  const made = await tracked('POST', `/api/apps/installations/${installationId}/keys`, c.partner, { name: 'Probe key', expiresInDays: 30 });
  const key = (made.json?.secret as string) ?? '';
  const keyId = ((made.json?.key as { id?: string } | undefined)?.id) ?? '';
  const { data: stored } = await service.from('api_tokens').select('token_hash, token_prefix').eq('id', keyId).maybeSingle();
  const listed = await tracked('GET', `/api/apps/installations/${installationId}/keys`, c.partner);
  record(next(),
    made.status === 201 && key.startsWith('lmx_key_') && !!stored && stored.token_hash !== key && key.startsWith(stored.token_prefix as string)
      && listed.status === 200 && !listed.full.includes(key.slice(16)),
    `${show(made)}; stored ${JSON.stringify(stored)}; list ${listed.status}`);

  // ── Fixtures: a matter and a task in each firm, and B's own app ──
  const aMatter = mintId('matter');
  const aSideMatter = mintId('matter');
  const bMatter = mintId('matter');
  const bTask = mintId('task');
  await insertOrThrow('matters', { notion_id: aMatter, name: 'API probe matter A', firm_id: firmIds.P });
  await insertOrThrow('matters', { notion_id: aSideMatter, name: 'API probe side matter A', firm_id: firmIds.P });
  await insertOrThrow('matters', { notion_id: bMatter, name: 'API probe matter B', firm_id: firmIds.S });
  await insertOrThrow('tasks', { notion_id: bTask, name: 'B task', matter_id: bMatter, firm_id: firmIds.S });
  const seeded = Array.from({ length: 250 }, (_, n) => ({
    notion_id: `task-apiprobe-${String(n).padStart(4, '0')}`, name: `Seeded ${n}`, matter_id: aMatter, firm_id: firmIds.P,
  }));
  const { error: seedErr } = await service.from('tasks').insert(seeded);
  if (seedErr) throw new Error(`task seed failed: ${seedErr.message}`);

  // ── Reads ──
  const mine = await call('GET', `/api/v1/matters/${aMatter}`, key);
  record(next(), mine.status === 200 && mine.json?.id === aMatter, show(mine));
  const theirs = await call('GET', `/api/v1/matters/${bMatter}`, key);
  record(next(), theirs.status === 404 && theirs.json?.code === 'not_found', show(theirs));
  const tasks = await call('GET', `/api/v1/tasks?matter_id=${aMatter}&limit=5`, key);
  record(next(), tasks.status === 200 && Array.isArray(tasks.json?.data) && (tasks.json?.data as unknown[]).length === 5, show(tasks));
  const theirTask = await call('GET', `/api/v1/tasks/${bTask}`, key);
  record(next(), theirTask.status === 404, show(theirTask));

  // ── Every other endpoint, against a record of A and one of B ──
  await installPracticeAreasForProbe(service, firmIds.P, 'apps-probe');
  const reader = await createApiAppForProbe(service, firmIds.P, { name: 'Apps probe reader', role: 'admin', scopes: READ_SCOPES });
  const rk = reader.key;
  const today = manilaToday();
  const midday = (day: string) => new Date(new Date(manilaDayStart(day)).getTime() + 3 * 60 * 60 * 1000).toISOString();
  const rec: Record<(typeof ID_ENDPOINTS)[number] | 'hearing' | 'meeting' | 'dtr', { A: string; B: string }> = {
    clients: { A: mintId('client'), B: mintId('client') },
    deliverables: { A: mintId('deliverable'), B: mintId('deliverable') },
    subjects: { A: '', B: '' },
    files: { A: mintId('file'), B: mintId('file') },
    invoices: { A: '', B: '' },
    hearing: { A: mintId('hearing'), B: mintId('hearing') },
    meeting: { A: mintId('meeting'), B: mintId('meeting') },
    dtr: { A: mintId('dtr'), B: mintId('dtr') },
  };
  for (const [side, firm, matter] of [['A', firmIds.P, aMatter], ['B', firmIds.S, bMatter]] as const) {
    await insertOrThrow('clients', { notion_id: rec.clients[side], name: `API probe client ${side}`, client_code: 9001, firm_id: firm });
    await insertOrThrow('deliverables', {
      notion_id: rec.deliverables[side], name: `API probe deliverable ${side}`, matter_id: matter, type: 'External',
      external_due_date: today, firm_id: firm,
    });
    await insertOrThrow('files', { notion_id: rec.files[side], name: `API probe file ${side}`, matter_id: matter, file_urls: [], firm_id: firm });
    await insertOrThrow('hearings', { notion_id: rec.hearing[side], name: `API probe hearing ${side}`, matter_id: matter, date: midday(today), firm_id: firm });
    await insertOrThrow('meetings', { notion_id: rec.meeting[side], name: `API probe meeting ${side}`, matter_id: matter, date_start: midday(today), firm_id: firm });
    await insertOrThrow('dtr', { notion_id: rec.dtr[side], matter_id: matter, date: today, hours: 1, firm_id: firm });
    const { data: company, error: companyErr } = await service.from('corporations')
      .insert({ approved_name: `API probe company ${side}`, firm_id: firm }).select('id').single();
    if (companyErr) throw new Error(`corporation fixture failed: ${companyErr.message}`);
    rec.subjects[side] = company.id as string;
    const { data: invoice, error: invoiceErr } = await service.from('invoices').insert({
      invoice_number: `APIPROBE-${side}-${Date.now()}`, client_name: `API probe client ${side}`, billing_month: today.slice(0, 7),
      invoice_kind: 'monthly', firm_id: firm,
    }).select('id').single();
    if (invoiceErr) throw new Error(`invoice fixture failed: ${invoiceErr.message}`);
    rec.invoices[side] = String(invoice.id);
  }

  const meta = await call('GET', '/api/v1/meta', rk);
  record(next(), meta.status === 200 && (meta.json?.firm as { id?: string } | undefined)?.id === firmIds.P, show(meta));
  for (const e of ID_ENDPOINTS) {
    const own = await call('GET', `/api/v1/${e}/${rec[e].A}`, rk);
    record(next(), own.status === 200 && String(own.json?.id) === rec[e].A, show(own));
    const other = await call('GET', `/api/v1/${e}/${rec[e].B}`, rk);
    record(next(), other.status === 404 && other.json?.code === 'not_found', show(other));
  }

  const { data: sTeam } = await service.from('team').select('person_id').eq('firm_id', firmIds.S);
  const { data: pTeam } = await service.from('team').select('person_id').eq('firm_id', firmIds.P).limit(1);
  const listFixture: Record<(typeof LIST_ENDPOINTS)[number], { A: string; B: string[] }> = {
    matters: { A: aMatter, B: [bMatter] },
    clients: { A: rec.clients.A, B: [rec.clients.B] },
    deliverables: { A: rec.deliverables.A, B: [rec.deliverables.B] },
    subjects: { A: rec.subjects.A, B: [rec.subjects.B] },
    files: { A: rec.files.A, B: [rec.files.B] },
    invoices: { A: rec.invoices.A, B: [rec.invoices.B] },
    'time-entries': { A: rec.dtr.A, B: [rec.dtr.B] },
    people: { A: (pTeam?.[0]?.person_id as string) ?? '', B: ((sTeam ?? []) as { person_id: string }[]).map((r) => r.person_id) },
  };
  let peopleRows: Record<string, unknown>[] = [];
  for (const e of LIST_ENDPOINTS) {
    const r = await call('GET', `/api/v1/${e}?limit=200`, rk);
    const rows = ((r.json?.data as Record<string, unknown>[] | undefined) ?? []);
    if (e === 'people') peopleRows = rows;
    const ids = new Set(rows.map((row) => String(row.id)));
    const { A, B } = listFixture[e];
    record(next(), r.status === 200 && !!A && ids.has(A) && B.length > 0 && B.every((b) => !ids.has(b)),
      `${show(r)}; A listed ${ids.has(A)}; B listed ${B.filter((b) => ids.has(b)).length}`);
  }

  const cal = await call('GET', `/api/v1/calendar-items?from=${today}&to=${addDays(today, 1)}`, rk);
  const calIds = new Set(((cal.json?.data as { id: string }[] | undefined) ?? []).map((r) => r.id));
  const calA = [rec.hearing.A, rec.meeting.A, rec.deliverables.A];
  const calB = [rec.hearing.B, rec.meeting.B, rec.deliverables.B];
  record(next(), cal.status === 200 && calA.every((id) => calIds.has(id)) && calB.every((id) => !calIds.has(id)),
    `${show(cal)}; A ${calA.filter((id) => calIds.has(id)).length}/3; B ${calB.filter((id) => calIds.has(id)).length}`);
  const wide = await call('GET', `/api/v1/calendar-items?from=${today}&to=${addDays(today, 32)}`, rk);
  record(next(), wide.status === 400 && wide.json?.code === 'validation_failed', show(wide));
  record(next(), peopleRows.length > 0 && peopleRows.every((row) => !('monthly_salary' in row) && !('salary' in row)),
    `fields ${Object.keys(peopleRows[0] ?? {}).join(', ')}`);

  await service.from('firm_integrations').update({ enabled: false }).eq('firm_id', firmIds.P).eq('feature', 'corporate_secretary');
  const goneList = await call('GET', '/api/v1/subjects?type=corporation', rk);
  const goneOne = await call('GET', `/api/v1/subjects/${rec.subjects.A}`, rk);
  await service.from('firm_integrations').update({ enabled: true }).eq('firm_id', firmIds.P).eq('feature', 'corporate_secretary');
  record(next(), goneList.status === 404 && goneList.json?.code === 'app_not_installed'
    && goneOne.status === 404 && goneOne.json?.code === 'app_not_installed', `list ${show(goneList)}; record ${show(goneOne)}`);
  const badCursor = await call('GET', `/api/v1/invoices?cursor=${encodeCursor('not-a-number')}`, rk);
  record(next(), badCursor.status === 400 && badCursor.json?.code === 'validation_failed', show(badCursor));
  const started = await call('POST', '/api/v1/files/uploads', rk, { matter_id: aMatter, name: 'apps probe.pdf', size: 4 });
  const upload = (started.json ?? {}) as { id?: string; upload_url?: string; storage_path?: string };
  if (upload.upload_url) {
    await probeFetch(upload.upload_url, { method: 'PUT', headers: { 'content-type': 'application/pdf' }, body: new Uint8Array([37, 80, 68, 70]) });
  }
  const completed = await call('POST', `/api/v1/files/uploads/${upload.id ?? 'x'}/complete`, rk, {
    matter_id: aMatter, name: 'apps probe.pdf', storage_path: upload.storage_path ?? '',
  });
  record(next(), started.status === 201 && completed.status === 201 && completed.json?.matter_id === aMatter,
    `start ${show(started)}; complete ${show(completed)}`);
  if (upload.storage_path) await service.storage.from('files').remove([upload.storage_path]);

  // ── Writes ──
  const { data: inst2 } = await service.from('app_installations').select('service_account_id').eq('id', installationId).single();
  const narrowKey = await tracked('POST', `/api/apps/installations/${installationId}/keys`, c.partner, { name: 'Read only', expiresInDays: 30, scopes: ['matters:read'] });
  const roKey = (narrowKey.json?.secret as string) ?? '';
  const taskBody = { name: 'Made by the probe app', matter_id: aMatter };
  const noScope = await call('POST', '/api/v1/tasks', roKey, taskBody);
  record(next(), noScope.status === 403 && noScope.json?.code === 'scope_missing' && noScope.json?.required_scope === 'tasks:write' && !!inst2,
    show(noScope));
  const made1 = await call('POST', '/api/v1/tasks', key, taskBody, { 'Idempotency-Key': 'probe-create-1' });
  const replay = await call('POST', '/api/v1/tasks', key, taskBody, { 'Idempotency-Key': 'probe-create-1' });
  const taskId = (made1.json?.id as string) ?? '';
  const { count: madeCount } = await service.from('tasks').select('notion_id', { count: 'exact', head: true })
    .eq('firm_id', firmIds.P).eq('name', 'Made by the probe app');
  record(next(), made1.status === 201 && replay.status === 201 && replay.json?.id === taskId && madeCount === 1,
    `${show(made1)}; replay ${show(replay)}; rows ${madeCount}`);
  const conflict = await call('POST', '/api/v1/tasks', key, { ...taskBody, name: 'A different task' }, { 'Idempotency-Key': 'probe-create-1' });
  record(next(), conflict.status === 409 && conflict.json?.code === 'idempotency_conflict', show(conflict));
  const concurrentBody = { name: 'Concurrent probe task', matter_id: aSideMatter };
  const pair = await Promise.all([0, 1].map(() =>
    call('POST', '/api/v1/tasks', key, concurrentBody, { 'Idempotency-Key': 'probe-concurrent-1' })));
  const { count: concurrentCount } = await service.from('tasks').select('notion_id', { count: 'exact', head: true })
    .eq('firm_id', firmIds.P).eq('name', 'Concurrent probe task');
  record(next(), concurrentCount === 1 && pair.some((r) => r.status === 201)
    && pair.every((r) => r.status === 201 || (r.status === 409 && r.json?.code === 'idempotency_in_progress')),
    `${pair.map(show).join(' | ')}; rows ${concurrentCount}`);
  const crossWrite = await call('POST', '/api/v1/tasks', key, { name: 'Should not land', matter_id: bMatter });
  const { count: crossCount } = await service.from('tasks').select('notion_id', { count: 'exact', head: true }).eq('name', 'Should not land');
  record(next(), crossWrite.status === 404 && crossCount === 0, `${show(crossWrite)}; rows ${crossCount}`);
  const changed = await call('PATCH', `/api/v1/tasks/${taskId}`, key, { status: 'Done' });
  record(next(), changed.status === 200 && changed.json?.done === true, show(changed));

  let audited: { actor_type: string; app_id: string; performed_by_name: string }[] = [];
  for (let attempt = 0; attempt < 12; attempt += 1) {
    const { data } = await service.from('audit_log').select('actor_type, app_id, performed_by_name')
      .eq('firm_id', firmIds.P).eq('entity_type', 'Task').eq('entity_id', taskId);
    audited = (data ?? []) as typeof audited;
    if (audited.length >= 2) break;
    await new Promise((r) => setTimeout(r, 300));
  }
  record(next(), audited.length === 2 && audited.every((a) => a.actor_type === 'app' && a.app_id === appId && a.performed_by_name.endsWith('(app)')),
    JSON.stringify(audited));

  // ── Parity: the Tasks app and /api/v1 are the same lib/core/tasks ──
  const parityName = `Parity probe task ${Date.now()}`;
  const viaApp = await tracked('POST', '/api/task', c.partner, { name: parityName, matterId: aSideMatter, dueDate: null, priority: null, assigneeIds: [] });
  const { data: parityRow } = await service.from('tasks').select('notion_id').eq('firm_id', firmIds.P).eq('name', parityName).maybeSingle();
  const appTaskId = (parityRow?.notion_id as string | undefined) ?? '';
  const appDto = await call('GET', `/api/v1/tasks/${appTaskId}`, key);
  const apiDto = await call('GET', `/api/v1/tasks/${taskId}`, key);
  const shapeOf = (j: Record<string, unknown> | null) => Object.keys(j ?? {}).sort().join(',');
  const bothParse = taskSchema.safeParse(appDto.json).success && taskSchema.safeParse(apiDto.json).success;
  record(next(), viaApp.status === 200 && viaApp.json?.ok === true && appDto.status === 200 && apiDto.status === 200
    && bothParse && shapeOf(appDto.json) === shapeOf(apiDto.json) && appDto.json?.matter_id === aSideMatter,
    `app ${show(viaApp)}; via app ${show(appDto)}; via API ${show(apiDto)}; both parse ${bothParse}`);

  const doneInApp = await tracked('PATCH', '/api/task', c.partner, { id: appTaskId, done: true });
  const afterDone = await call('GET', `/api/v1/tasks/${appTaskId}`, key);
  record(next(), doneInApp.status === 200 && doneInApp.json?.done === true && afterDone.json?.done === true && afterDone.json?.status === 'Done',
    `patch ${show(doneInApp)}; read ${show(afterDone)}`);

  const { data: partnerRow } = await service.from('team').select('person_id').eq('firm_id', firmIds.P).eq('email', email('partner')).single();
  let appAudit: { actor_type: string; action: string; performed_by: string; app_id: string | null }[] = [];
  for (let attempt = 0; attempt < 12; attempt += 1) {
    const { data } = await service.from('audit_log').select('actor_type, action, performed_by, app_id')
      .eq('firm_id', firmIds.P).eq('entity_type', 'Task').eq('entity_id', appTaskId);
    appAudit = (data ?? []) as typeof appAudit;
    if (appAudit.length >= 2) break;
    await new Promise((r) => setTimeout(r, 300));
  }
  const appActions = appAudit.map((a) => a.action).sort().join(',');
  record(next(), appActions === 'created,updated'
    && appAudit.every((a) => a.actor_type === 'human' && a.performed_by === partnerRow?.person_id && a.app_id === null)
    && audited.length === 2 && audited.every((a) => a.actor_type === 'app'),
    `Tasks app ${JSON.stringify(appAudit)}; API ${JSON.stringify(audited)}`);

  const { data: lawyerRow } = await service.from('team').select('person_id').eq('firm_id', firmIds.P).eq('email', email('lawyer')).single();
  const notTheirs = await tracked('PATCH', '/api/task', c.lawyer, { id: appTaskId, done: false });
  const { data: stillDone } = await service.from('tasks').select('done').eq('notion_id', appTaskId).single();
  await service.from('tasks').update({ assignee_ids: [lawyerRow?.person_id as string] }).eq('notion_id', appTaskId);
  const assigned = await tracked('PATCH', '/api/task', c.lawyer, { id: appTaskId, done: false });
  const { data: undone } = await service.from('tasks').select('done, status').eq('notion_id', appTaskId).single();
  record(next(), notTheirs.status === 403 && stillDone?.done === true && assigned.status === 200 && undone?.done === false
    && undone?.status === 'In progress',
    `unassigned ${show(notTheirs)} (done after: ${stillDone?.done}); assigned ${show(assigned)}; row ${JSON.stringify(undone)}`);

  const otherName = `Not the lawyer's task ${Date.now()}`;
  const other = await tracked('POST', '/api/task', c.partner, { name: otherName, matterId: aSideMatter, dueDate: null, priority: null, assigneeIds: [] });
  const tasksPage = await send('GET', '/dashboard/tasks', c.lawyer);
  const taskPage = await send('GET', `/dashboard/tasks/${appTaskId}`, c.lawyer);
  record(next(), other.status === 200 && tasksPage.status === 200 && tasksPage.full.includes(parityName) && !tasksPage.full.includes(otherName)
    && taskPage.status === 200 && taskPage.full.includes(parityName),
    `control task ${show(other)}; list ${tasksPage.status} (assigned listed: ${tasksPage.full.includes(parityName)}, other listed: ${tasksPage.full.includes(otherName)}); detail ${taskPage.status}`);

  // A task with no matter: the partner and finance read it through RLS, but no
  // JWT writes it (tasks_matter_write needs the matter), so the Tasks app's
  // write has to go through the firm's client once the assignee rule passes.
  const { data: financeRow } = await service.from('team').select('person_id').eq('firm_id', firmIds.P).eq('email', email('finance')).single();
  const looseId = mintId('task');
  await insertOrThrow('tasks', {
    firm_id: firmIds.P, notion_id: looseId, name: `Probe task with no matter ${Date.now()}`, matter_id: null,
    assignee_ids: [financeRow?.person_id as string],
  });
  const looseRow = async () => (await service.from('tasks').select('done, status').eq('notion_id', looseId).single()).data;
  const byPartner = await tracked('PATCH', '/api/task', c.partner, { id: looseId, done: true });
  const afterPartner = await looseRow();
  const byFinance = await tracked('PATCH', '/api/task', c.finance, { id: looseId, done: false });
  const afterFinance = await looseRow();
  const byLawyer = await tracked('PATCH', '/api/task', c.lawyer, { id: looseId, done: true });
  const afterLawyer = await looseRow();
  await service.from('tasks').delete().eq('notion_id', looseId);
  record(next(), byPartner.status === 200 && afterPartner?.done === true
    && byFinance.status === 200 && afterFinance?.done === false && afterFinance?.status === 'In progress'
    && (byLawyer.status === 403 || byLawyer.status === 404) && afterLawyer?.done === false,
    `partner ${show(byPartner)} (row ${JSON.stringify(afterPartner)}); finance assignee ${show(byFinance)} (row ${JSON.stringify(afterFinance)}); `
    + `lawyer ${show(byLawyer)} (row ${JSON.stringify(afterLawyer)})`);

  // ── Keys that no longer work ──
  const revokedKey = await tracked('POST', `/api/apps/installations/${installationId}/keys`, c.partner, { name: 'To revoke', expiresInDays: 30 });
  const revokedId = ((revokedKey.json?.key as { id?: string } | undefined)?.id) ?? '';
  await tracked('DELETE', `/api/apps/installations/${installationId}/keys/${revokedId}`, c.partner);
  const revoked = await call('GET', '/api/v1/me', revokedKey.json?.secret as string);
  record(next(), revoked.status === 401 && revoked.json?.code === 'token_revoked', show(revoked));

  const expiring = await tracked('POST', `/api/apps/installations/${installationId}/keys`, c.partner, { name: 'To expire', expiresInDays: 1 });
  const expId = ((expiring.json?.key as { id?: string } | undefined)?.id) ?? '';
  const past = new Date(Date.now() - 2 * 60 * 60 * 1000);
  await service.from('api_tokens').update({ created_at: new Date(past.getTime() - 60_000).toISOString(), expires_at: past.toISOString() }).eq('id', expId);
  const expired = await call('GET', '/api/v1/me', expiring.json?.secret as string);
  record(next(), expired.status === 401 && expired.json?.code === 'token_expired', show(expired));

  await service.from('app_installations').update({ status: 'suspended' }).eq('id', installationId);
  const suspended = await call('GET', '/api/v1/me', key);
  await service.from('app_installations').update({ status: 'active' }).eq('id', installationId);
  record(next(), suspended.status === 403 && suspended.json?.code === 'app_suspended', show(suspended));

  const narrowed = await tracked('PATCH', `/api/apps/installations/${installationId}`, c.partner, {
    scopes: ['matters:read', 'tasks:read', 'tasks:write', 'files:read'],
  });
  const lostScope = await call('GET', `/api/v1/files/x/content`, key);
  record(next(), narrowed.status === 200 && narrowed.json?.effect === 'narrow' && lostScope.status === 403 && lostScope.json?.code === 'scope_not_granted',
    `narrow ${show(narrowed)}; call ${show(lostScope)}`);
  const { data: afterNarrow } = await service.from('app_installations').select('webhook_hosts').eq('id', installationId).single();
  const widenSpec = checkInternalSpec({ ...spec.spec });
  if (!widenSpec.ok) throw new Error('spec');
  const widened = await tracked('PATCH', `/api/apps/installations/${installationId}`, c.partner, {
    scopes: widenSpec.spec.scopes, consentHash: hashConsent(internalConsentDocument(widenSpec.spec)),
  });
  record(next(), JSON.stringify(afterNarrow?.webhook_hosts) === JSON.stringify(['hooks.probe.example'])
    && widened.status === 200 && widened.json?.effect === 'reconsent',
    `hosts after narrowing ${JSON.stringify(afterNarrow?.webhook_hosts)}; re-widen ${show(widened)}`);

  // The database half of the narrowing rule, straight at the one writer.
  const { data: grantBefore } = await service.from('app_installations').select('granted_scopes').eq('id', installationId).single();
  const held = (grantBefore?.granted_scopes as string[] | undefined) ?? [];
  const narrowArgs = (expected: Record<string, unknown>, scopes: string[]) => ({
    p_firm_id: firmIds.P, p_effect: 'narrow', p_app_ids: [appId], p_feature: null, p_expected: expected,
    p_install: { granted_scopes: scopes }, p_consent: { action: 'narrow', actor_type: 'system', actor_name: 'apps-probe' },
    p_request_id: null,
  });
  const stale = await service.rpc('apply_app_change', narrowArgs({ installation: 'active', grant: { granted_scopes: ['matters:read'] } }, ['matters:read']));
  const sneaky = await service.rpc('apply_app_change', narrowArgs({ installation: 'active' }, [...held, 'invoices:read']));
  const { data: grantAfter } = await service.from('app_installations').select('granted_scopes').eq('id', installationId).single();
  const after = (grantAfter?.granted_scopes as string[] | undefined) ?? [];
  record(next(), stale.error?.code === 'PT409' && !sneaky.error && JSON.stringify(after) === JSON.stringify(held),
    `stale ${stale.error?.code ?? 'applied'}; widening narrow ${sneaky.error?.code ?? 'applied'}; before ${held.join(',')}; after ${after.join(',')}`);

  // fetch will not send a Host of our choosing, so the other firm's address
  // is the server's other name: 127.0.0.1, mapped to firm S for the check.
  const otherHost = new URL(BASE_URL);
  otherHost.hostname = otherHost.hostname === '127.0.0.1' ? 'localhost' : '127.0.0.1';
  const { data: taken } = await service.from('firm_domains').select('firm_id').eq('domain', otherHost.hostname).maybeSingle();
  if (taken) {
    skip(next(), `${otherHost.hostname} is already mapped to a firm on this instance; not remapping it`);
  } else {
    const { error: domainErr } = await service.from('firm_domains').insert({ firm_id: firmIds.S, domain: otherHost.hostname, is_primary: true });
    if (domainErr) throw new Error(`firm_domains fixture failed: ${domainErr.message}`);
    const misdirected = await call('GET', '/api/v1/me', key, undefined, {}, otherHost.origin);
    await service.from('firm_domains').delete().eq('firm_id', firmIds.S).eq('domain', otherHost.hostname);
    record(next(), misdirected.status === 421 && misdirected.json?.code === 'misdirected_host', show(misdirected));
  }

  const staff = await call('GET', '/api/matters', key);
  const staffTask = await call('POST', '/api/task', key, { name: 'x' });
  const notServed = (r: Reply) => r.status === 401 || (r.status >= 300 && r.status < 400);
  record(next(), notServed(staff) && notServed(staffTask), `matters ${show(staff)}; task ${show(staffTask)}`);

  const cookieOnly = await probeFetch(`${BASE_URL}/api/v1/matters`, { headers: { cookie: c.partner }, redirect: 'manual' });
  const cookieBody = await cookieOnly.text();
  seen.push(cookieBody);
  record(next(), cookieOnly.status === 401, `HTTP ${cookieOnly.status} — ${cookieBody.slice(0, 120)}`);

  // A service account's own session, as a cookie, opens nothing a person can.
  const { data: sa } = await service.from('service_accounts').select('auth_user_id').eq('id', inst2!.service_account_id).single();
  const svc = await signInAsServiceAccount(URL_, ANON_KEY, sa!.auth_user_id as string);
  const jar = new Map<string, string>();
  const ssr = createServerClient(URL_, ANON_KEY, {
    cookies: {
      getAll: () => [...jar].map(([name, value]) => ({ name, value })),
      setAll: (list) => { for (const ck of list) jar.set(ck.name, ck.value); },
    },
  });
  await ssr.auth.setSession({ access_token: svc.accessToken, refresh_token: svc.refreshToken });
  const svcCookie = [...jar].map(([n, v]) => `${n}=${encodeURIComponent(v)}`).join('; ');
  const asSvc = await send('GET', '/api/me/nav-counts', svcCookie);
  const asSvcBearer = await call('GET', '/api/me/nav-counts', null, undefined, { Authorization: `Bearer ${svc.accessToken}` });
  record(next(), !!svcCookie && notServed(asSvc) && notServed(asSvcBearer), `cookie ${show(asSvc)}; bearer ${show(asSvcBearer)}`);

  // ── Paging and limits ──
  const walked: string[] = [];
  let cursor: string | null = null;
  let pages = 0;
  for (; pages < 10; pages += 1) {
    const r = await call('GET', `/api/v1/tasks?matter_id=${aMatter}&limit=100${cursor ? `&cursor=${cursor}` : ''}`, key);
    if (r.status !== 200 || !r.json) break;
    const page = r.json as { data: { id: string }[]; next_cursor: string | null };
    walked.push(...page.data.map((t) => t.id));
    cursor = page.next_cursor;
    if (!cursor) break;
  }
  const expected = [...seeded.map((t) => t.notion_id), taskId].sort();
  record(next(), JSON.stringify([...walked].sort()) === JSON.stringify(expected) && new Set(walked).size === walked.length,
    `walked ${walked.length} in ${pages + 1} pages; expected ${expected.length}`);
  const tooMany = await call('GET', '/api/v1/tasks?limit=201', key);
  record(next(), tooMany.status === 400 && tooMany.json?.code === 'validation_failed', show(tooMany));

  const { data: firmRow } = await service.from('firms').select('settings').eq('id', firmIds.P).single();
  const settings = (firmRow?.settings ?? {}) as Record<string, unknown>;
  await service.from('firms').update({ settings: { ...settings, apiLimits: { perKeyPerMinute: 3, perFirmPerMinute: 3000, contentPerMinute: 60 } } }).eq('id', firmIds.P);
  const limitKey = await tracked('POST', `/api/apps/installations/${installationId}/keys`, c.partner, { name: 'Limited', expiresInDays: 30 });
  let last: Reply & { headers: Headers } = { status: 0, json: null, text: '', full: '', headers: new Headers() };
  for (let n = 0; n < 4; n += 1) last = await call('GET', '/api/v1/me', limitKey.json?.secret as string);
  await service.from('firms').update({ settings }).eq('id', firmIds.P);
  record(next(), last.status === 429 && last.json?.code === 'rate_limited' && !!last.headers.get('retry-after'),
    `${show(last)}; Retry-After ${last.headers.get('retry-after')}`);

  // The firm's ceiling spans keys: two keys share it.
  await nearMinuteStart();
  const minute = new Date(Math.floor(Date.now() / 60_000) * 60_000).toISOString();
  const { data: usage } = await service.from('api_usage_minute').select('calls').eq('firm_id', firmIds.P).eq('minute', minute);
  const used = ((usage ?? []) as { calls: number }[]).reduce((n, r) => n + r.calls, 0);
  await service.from('firms').update({ settings: { ...settings, apiLimits: { perKeyPerMinute: 600, perFirmPerMinute: used + 2, contentPerMinute: 60 } } }).eq('id', firmIds.P);
  const firm1 = await call('GET', '/api/v1/me', key);
  const firm2 = await call('GET', '/api/v1/me', rk);
  const firm3 = await call('GET', '/api/v1/me', key);
  await service.from('firms').update({ settings }).eq('id', firmIds.P);
  record(next(), firm1.status === 200 && firm2.status === 200 && firm3.status === 429 && firm3.json?.code === 'rate_limited',
    `used ${used}; ${[firm1, firm2, firm3].map((r) => r.status).join(', ')}`);

  // ── Documents ──
  const bFile = mintId('file');
  const aFile = mintId('file');
  const aPath = firmStoragePath(firmIds.P, `apps-probe/${aFile}.pdf`);
  await service.storage.from('files').upload(aPath, new Uint8Array([37, 80, 68, 70]), { contentType: 'application/pdf', upsert: true });
  await insertOrThrow('files', { notion_id: bFile, name: 'B document', matter_id: bMatter, firm_id: firmIds.S, file_urls: [{ name: 'b.pdf', url: '', path: firmStoragePath(firmIds.S, 'x/b.pdf') }] });
  await insertOrThrow('files', { notion_id: aFile, name: 'A document', matter_id: aMatter, firm_id: firmIds.P, file_urls: [{ name: 'a.pdf', url: '', path: aPath }] });
  const notMine = await call('GET', `/api/v1/files/${bFile}/content`, key);
  record(next(), notMine.status === 404 && !notMine.headers.get('location'), show(notMine));
  const download = await call('GET', `/api/v1/files/${aFile}/content`, key);
  record(next(), download.status === 302 && /token=/.test(download.headers.get('location') ?? ''), `HTTP ${download.status}; location ${download.headers.get('location')?.slice(0, 80)}`);
  let downloadAudit: { actor_type: string; app_id: string | null }[] = [];
  for (let attempt = 0; attempt < 12; attempt += 1) {
    const { data } = await service.from('audit_log').select('actor_type, app_id')
      .eq('firm_id', firmIds.P).eq('entity_type', 'File').eq('entity_id', aFile).eq('action', 'files.downloaded');
    downloadAudit = (data ?? []) as typeof downloadAudit;
    if (downloadAudit.length > 0) break;
    await new Promise((r) => setTimeout(r, 300));
  }
  record(next(), downloadAudit.length === 1 && downloadAudit[0].actor_type === 'app' && downloadAudit[0].app_id === appId,
    JSON.stringify(downloadAudit));

  await nearMinuteStart();
  await service.from('firms').update({ settings: { ...settings, apiLimits: { perKeyPerMinute: 600, perFirmPerMinute: 3000, contentPerMinute: 1 } } }).eq('id', firmIds.P);
  const contentKey = await tracked('POST', `/api/apps/installations/${installationId}/keys`, c.partner, { name: 'Content limited', expiresInDays: 30 });
  const content1 = await call('GET', `/api/v1/files/${aFile}/content`, contentKey.json?.secret as string);
  const content2 = await call('GET', `/api/v1/files/${aFile}/content`, contentKey.json?.secret as string);
  await service.from('firms').update({ settings }).eq('id', firmIds.P);
  record(next(), content1.status === 302 && content2.status === 429 && content2.json?.code === 'rate_limited',
    `${show(content1)}; ${show(content2)}`);
  await service.storage.from('files').remove([aPath]);

  // ── Webhooks and events (phase 1c) ──
  {
    let h = 0;
    const hk = () => HOOK_CHECKS[h++];
    const hookSpec = checkInternalSpec({
      name: 'Apps probe hooks', role: 'admin', disclosure: 'A probe of webhooks on the test instance; nothing leaves it',
      scopes: ['matters:read', 'tasks:read', 'webhooks:manage'], webhookHosts: ['localtest.me'], eventTypes: ['task.created'],
    });
    if (!hookSpec.ok) throw new Error(hookSpec.problems.join());
    const madeApp = await tracked('POST', '/api/apps/internal', c.partner, { ...hookSpec.spec, consentHash: hashConsent(internalConsentDocument(hookSpec.spec)) });
    const { data: hInst } = await service.from('app_installations').select('id').eq('firm_id', firmIds.P).eq('app_id', (madeApp.json?.appId as string) ?? '').maybeSingle();
    const hInstId = (hInst?.id as string) ?? '';
    const hKeyRes = await tracked('POST', `/api/apps/installations/${hInstId}/keys`, c.partner, { name: 'Hooks key', expiresInDays: 30 });
    const hk1 = (hKeyRes.json?.secret as string) ?? '';
    record(hk(), madeApp.status === 201 && !!hInstId && hKeyRes.status === 201, `app ${show(madeApp)}; key ${show(hKeyRes)}`);

    const lawyerList = await tracked('GET', `/api/apps/installations/${hInstId}/webhooks`, c.lawyer);
    const lawyerAdd = await tracked('POST', `/api/apps/installations/${hInstId}/webhooks`, c.lawyer, { url: 'https://hooks.localtest.me/x', events: ['task.created'] });
    record(hk(), lawyerList.status === 403 && lawyerAdd.status === 403, `list ${show(lawyerList)}; add ${show(lawyerAdd)}`);

    const badUrls = [
      'https://169.254.169.254/', 'https://10.0.0.1/', 'https://[::1]/', 'http://hooks.localtest.me/', 'https://u:p@hooks.localtest.me/',
      'https://hooks.localtest.me:8443/', 'https://elsewhere.example.com/', `https://${new URL(BASE_URL).hostname}/`,
    ];
    const apiBad = await Promise.all(badUrls.map((u) => call('POST', '/api/v1/webhook-endpoints', hk1, { url: u, events: ['task.created'] })));
    record(hk(), apiBad.every((r) => r.status === 422 && r.json?.code === 'webhook_not_allowed'),
      apiBad.map((r, i) => `${badUrls[i]} → ${r.status}`).join('; '));
    const staffBad = [];
    for (const u of badUrls) staffBad.push(await tracked('POST', `/api/apps/installations/${hInstId}/webhooks`, c.partner, { url: u, events: ['task.created'] }));
    record(hk(), staffBad.every((r) => r.status === 422), staffBad.map((r, i) => `${badUrls[i]} → ${r.status}`).join('; '));
    const badEvent = await call('POST', '/api/v1/webhook-endpoints', hk1, { url: 'https://hooks.localtest.me/in', events: ['matter.created'] });
    record(hk(), badEvent.status === 422 && /matter\.created/.test(badEvent.full), show(badEvent));
    const { count: noEndpoints } = await service.from('webhook_endpoints').select('id', { count: 'exact', head: true }).eq('installation_id', hInstId);

    const created = await call('POST', '/api/v1/webhook-endpoints', hk1, { url: 'https://hooks.localtest.me/in', events: ['task.created'], description: 'probe' });
    const hookId = (created.json?.id as string) ?? '';
    const hookSecret = (created.json?.secret as string) ?? '';
    const { data: sealed } = await service.from('webhook_endpoints').select('secret_enc').eq('id', hookId).maybeSingle();
    record(hk(), noEndpoints === 0 && created.status === 201 && hookSecret.startsWith('whsec_') && !!sealed && !String(sealed.secret_enc).includes(hookSecret.slice(6)),
      `refusals left ${noEndpoints} rows; ${show(created)}`);
    const staffMade = await tracked('POST', `/api/apps/installations/${hInstId}/webhooks`, c.partner, { url: 'https://staff.localtest.me/in', events: ['task.created'] });
    const staffHookId = ((staffMade.json?.endpoint as { id?: string } | undefined)?.id) ?? '';
    record(hk(), staffMade.status === 201 && !!staffHookId && String(staffMade.json?.secret ?? '').startsWith('whsec_'), show(staffMade));

    const types = await call('GET', '/api/v1/event-types', hk1);
    const typeRows = (types.json?.data as { type: string; available: boolean }[] | undefined) ?? [];
    record(hk(), types.status === 200 && typeRows.find((t) => t.type === 'task.created')?.available === true
      && typeRows.find((t) => t.type === 'matter.created')?.available === false, show(types));

    try { await installForProbe(service, firmIds.S, 'api_access', 'apps-probe'); } catch { /* already installed */ }
    const bHooks = await createApiAppForProbe(service, firmIds.S, {
      name: 'Apps probe hooks B', role: 'admin', scopes: ['tasks:read', 'webhooks:manage'], webhookHosts: ['localtest.me'], eventTypes: ['task.created'],
    });
    const bEndpoint = await call('POST', '/api/v1/webhook-endpoints', bHooks.key, { url: 'https://b.localtest.me/in', events: ['task.created'] });
    const listed = await call('GET', '/api/v1/webhook-endpoints', hk1);
    const bListed = await call('GET', '/api/v1/webhook-endpoints', bHooks.key);
    const ids = ((listed.json?.data as { id: string }[] | undefined) ?? []).map((e) => e.id);
    const bIds = ((bListed.json?.data as { id: string }[] | undefined) ?? []).map((e) => e.id);
    record(hk(), listed.status === 200 && ids.includes(hookId) && ids.includes(staffHookId) && bEndpoint.status === 201
      && bIds.length === 1 && !bIds.includes(hookId) && !listed.full.includes('whsec_'),
      `A ${show(listed)}; B ${show(bListed)}`);

    const ping = await call('POST', `/api/v1/webhook-endpoints/${hookId}/test`, hk1, {});
    record(hk(), ping.status === 200 && ping.json?.status === 'blocked_target' && ping.json?.event_type === 'ping', show(ping));

    const rotated = await call('POST', `/api/v1/webhook-endpoints/${hookId}/rotate`, hk1, { overlap: true });
    const until = rotated.json?.previous_valid_until as string | undefined;
    record(hk(), rotated.status === 200 && String(rotated.json?.secret ?? '').startsWith('whsec_') && rotated.json?.secret !== hookSecret
      && !!until && new Date(until).getTime() > Date.now() + 23 * 3_600_000, show(rotated));

    const log = await call('GET', `/api/v1/webhook-endpoints/${hookId}/deliveries?limit=10`, hk1);
    const pingRow = ((log.json?.data as { id: string; event_type: string }[] | undefined) ?? []).find((d) => d.event_type === 'ping');
    const again = pingRow ? await call('POST', `/api/v1/webhook-deliveries/${pingRow.id}/redeliver`, hk1, {}) : null;
    record(hk(), log.status === 200 && !!pingRow && again?.status === 200 && again.json?.id === pingRow.id && again.json?.status === 'pending'
      && again.json?.attempt === 0, `log ${show(log)}; redeliver ${again ? show(again) : 'not sent'}`);

    {
      // Each refused request carries a body that would have worked for a partner.
      const hookBase = `/api/apps/installations/${hInstId}/webhooks/${staffHookId}`;
      const attempts: [string, string, unknown?][] = [
        ['PATCH', hookBase, { active: false }],
        ['DELETE', hookBase],
        ['POST', `${hookBase}/rotate`, { overlap: true }],
        ['POST', `${hookBase}/test`, {}],
        ['GET', `${hookBase}/deliveries`],
        ['POST', `/api/apps/installations/${hInstId}/deliveries/${pingRow?.id ?? ''}/redeliver`, {}],
      ];
      const snapshot = async () => {
        const { data: ep } = await service.from('webhook_endpoints').select('active, secret_enc').eq('id', staffHookId).maybeSingle();
        const { count: deliveries } = await service.from('webhook_deliveries').select('id', { count: 'exact', head: true }).eq('endpoint_id', staffHookId);
        const { data: pr } = await service.from('webhook_deliveries').select('status, attempt').eq('id', pingRow?.id ?? '').maybeSingle();
        return JSON.stringify({ ep, deliveries, pr });
      };
      const before = await snapshot();
      const lawyerTries = [];
      for (const [method, path, body] of attempts) lawyerTries.push(await tracked(method, path, c.lawyer, body));
      record(hk(), lawyerTries.every((r) => r.status === 403), lawyerTries.map((r, i) => `${attempts[i][0]} ${attempts[i][1].split('/').slice(-2).join('/')} → ${r.status}`).join('; '));
      const otherTries = [];
      for (const [method, path, body] of attempts) otherTries.push(await tracked(method, path, c.soloAdmin, body));
      record(hk(), otherTries.every((r) => r.status === 404), otherTries.map((r, i) => `${attempts[i][0]} ${attempts[i][1].split('/').slice(-2).join('/')} → ${r.status}`).join('; '));
      const after = await snapshot();
      record(hk(), before === after && JSON.parse(after).ep?.active === true, `before ${before.length} chars, after ${after.length}; same ${before === after}`);

      const staffTest = await tracked('POST', `${hookBase}/test`, c.partner, {});
      const staffLog = await tracked('GET', `${hookBase}/deliveries`, c.partner);
      const staffPing = ((staffLog.json?.deliveries as { id: string; eventType: string }[] | undefined) ?? []).find((d) => d.eventType === 'ping');
      const staffAgain = staffPing ? await tracked('POST', `/api/apps/installations/${hInstId}/deliveries/${staffPing.id}/redeliver`, c.partner, {}) : null;
      const testRow = staffTest.json?.delivery as { status?: string; attempt?: number } | undefined;
      record(hk(), staffTest.status === 200 && testRow?.status === 'blocked_target' && staffLog.status === 200 && !!staffPing && staffAgain?.status === 200,
        `test ${show(staffTest)}; log ${show(staffLog)}; redeliver ${staffAgain ? show(staffAgain) : 'not sent'}`);
    }

    const eventTask = mintId('task');
    await insertOrThrow('tasks', { notion_id: eventTask, name: 'Hooks probe task', matter_id: aMatter, firm_id: firmIds.P });
    const feed = await call('GET', '/api/v1/events?type=task.created&limit=200', hk1);
    const bFeed = await call('GET', '/api/v1/events?limit=200', bHooks.key);
    const feedIds = ((feed.json?.data as { data: { id: string } }[] | undefined) ?? []).map((e) => e.data.id);
    const bFeedIds = ((bFeed.json?.data as { data: { id: string } }[] | undefined) ?? []).map((e) => e.data.id);
    const { count: bQueued } = await service.from('webhook_deliveries').select('id, app_events!inner(resource_id)', { count: 'exact', head: true })
      .eq('firm_id', firmIds.S).eq('app_events.resource_id', eventTask);
    record(hk(), feed.status === 200 && feedIds.includes(eventTask) && bFeed.status === 200 && !bFeedIds.includes(eventTask) && bQueued === 0,
      `A feed ${show(feed)}; B feed ${show(bFeed)}; B queued ${bQueued}`);

    {
      // Its account is on no matter's team: the task is real, queued for it
      // (the control), and never mentioned to it.
      const lawyerHooks = await createApiAppForProbe(service, firmIds.P, {
        name: 'Apps probe hooks (lawyer)', role: 'lawyer', scopes: ['tasks:read', 'webhooks:manage'], webhookHosts: ['localtest.me'], eventTypes: ['task.created'],
      });
      const lEndpoint = await call('POST', '/api/v1/webhook-endpoints', lawyerHooks.key, { url: 'https://lawyer.localtest.me/in', events: ['task.created'] });
      const lEndpointId = (lEndpoint.json?.id as string) ?? '';
      const hiddenTask = mintId('task');
      await insertOrThrow('tasks', { notion_id: hiddenTask, name: 'Hooks probe task, not the app’s', matter_id: aMatter, firm_id: firmIds.P });
      const lFeed = await call('GET', '/api/v1/events?type=task.created&limit=200', lawyerHooks.key);
      const lLog = await call('GET', `/api/v1/webhook-endpoints/${lEndpointId}/deliveries?limit=100`, lawyerHooks.key);
      const aFeed = await call('GET', '/api/v1/events?type=task.created&limit=200', hk1);
      const lFeedIds = ((lFeed.json?.data as { data: { id: string } }[] | undefined) ?? []).map((e) => e.data.id);
      const aFeedIds = ((aFeed.json?.data as { data: { id: string } }[] | undefined) ?? []).map((e) => e.data.id);
      const lLogTypes = ((lLog.json?.data as { event_type: string }[] | undefined) ?? []).map((d) => d.event_type);
      const { count: lQueued } = await service.from('webhook_deliveries').select('id, app_events!inner(resource_id)', { count: 'exact', head: true })
        .eq('endpoint_id', lEndpointId).eq('app_events.resource_id', hiddenTask);
      record(hk(), lEndpoint.status === 201 && lFeed.status === 200 && !lFeedIds.includes(hiddenTask) && lLog.status === 200
        && !lLogTypes.includes('task.created') && lQueued === 1 && aFeedIds.includes(hiddenTask),
        `lawyer feed ${show(lFeed)}; lawyer log ${show(lLog)}; queued for it ${lQueued}; admin feed has it ${aFeedIds.includes(hiddenTask)}`);
    }

    const bPatch = await call('PATCH', `/api/v1/webhook-endpoints/${hookId}`, bHooks.key, { active: false });
    const bDelete = await call('DELETE', `/api/v1/webhook-endpoints/${hookId}`, bHooks.key);
    const { data: stillOn } = await service.from('webhook_endpoints').select('active').eq('id', hookId).maybeSingle();
    record(hk(), bPatch.status === 404 && bDelete.status === 404 && stillOn?.active === true, `patch ${show(bPatch)}; delete ${show(bDelete)}`);

    const off = await call('PATCH', `/api/v1/webhook-endpoints/${hookId}`, hk1, { active: false });
    const on = await tracked('PATCH', `/api/apps/installations/${hInstId}/webhooks/${hookId}`, c.partner, { active: true });
    const renamed = await call('PATCH', `/api/v1/webhook-endpoints/${hookId}`, hk1, { description: 'probe, renamed' });
    record(hk(), off.status === 200 && off.json?.active === false && on.status === 200 && renamed.status === 200 && renamed.json?.active === true,
      `off ${show(off)}; on ${show(on)}; renamed ${show(renamed)}`);

    const removedHook = await call('DELETE', `/api/v1/webhook-endpoints/${hookId}`, hk1);
    const { count: logLeft } = await service.from('webhook_deliveries').select('id', { count: 'exact', head: true }).eq('endpoint_id', hookId);
    const staffRemoved = await tracked('DELETE', `/api/apps/installations/${hInstId}/webhooks/${staffHookId}`, c.partner);
    record(hk(), removedHook.status === 200 && removedHook.json?.deleted === true && logLeft === 0 && staffRemoved.status === 200,
      `delete ${show(removedHook)}; log rows left ${logLeft}; staff delete ${show(staffRemoved)}`);

    let audited: { action: string }[] = [];
    for (let attempt = 0; attempt < 10; attempt++) {
      const { data } = await service.from('audit_log').select('action').eq('firm_id', firmIds.P).eq('actor_type', 'app')
        .eq('entity_type', 'WebhookEndpoint').eq('app_installation_id', hInstId);
      audited = (data ?? []) as { action: string }[];
      if (audited.length >= 6) break;
      await new Promise((r) => setTimeout(r, 500));
    }
    const actions = new Set(audited.map((a) => a.action));
    record(hk(), ['created', 'updated', 'secret_rotated', 'test_sent', 'deleted'].every((a) => actions.has(a)), `actions ${[...actions].join(', ')}`);
  }

  // ── Suggestions are an agent app's, never an internal app's (phase 2c) ──
  {
    const before = (await service.from('agent_proposals').select('id', { count: 'exact', head: true }).eq('firm_id', firmIds.P)).count ?? 0;
    const filed = await call('POST', '/api/v1/proposals', key, { kind: 'task', agent: 'any', matter_id: 'matter-x', payload: { name: 'x' } });
    const listed = await call('GET', '/api/v1/proposals', key);
    const after = (await service.from('agent_proposals').select('id', { count: 'exact', head: true }).eq('firm_id', firmIds.P)).count ?? 0;
    record(next(), filed.status === 403 && filed.json?.code === 'scope_missing' && listed.status === 403 && listed.json?.code === 'scope_missing'
      && after === before, `${show(filed)}; ${show(listed)}`);
  }

  // ── Removing the app stops its keys ──
  const removed = await tracked('POST', `/api/apps/${appId}/uninstall`, c.partner, { confirm: true });
  const afterRemoval = await call('GET', '/api/v1/me', key);
  const { data: saAfter } = await service.from('service_accounts').select('active').eq('id', inst2!.service_account_id).single();
  record(next(), removed.status === 200 && afterRemoval.status === 401 && saAfter?.active === false,
    `remove ${show(removed)}; call ${show(afterRemoval)}; account active ${saAfter?.active}`);
  const { count: cachedSessions } = await service.from('principal_sessions').select('principal_id', { count: 'exact', head: true })
    .eq('principal_id', inst2!.service_account_id);
  const { data: bannedUser } = await service.auth.admin.getUserById(sa!.auth_user_id as string);
  const bannedUntil = (bannedUser?.user as { banned_until?: string } | null)?.banned_until ?? null;
  const reminted = await mintSessionFor(sa!.auth_user_id as string);
  record(next(), !!bannedUntil && new Date(bannedUntil).getTime() > Date.now() && cachedSessions === 0 && reminted === null,
    `banned_until ${bannedUntil}; cached sessions ${cachedSessions}; minted ${reminted ? 'a session' : 'nothing'}`);

  const leaks = seen.flatMap(sessionJwts);
  const signedLinks = seen.filter((t) => /object\/sign\//.test(t)).length;
  record(next(), leaks.length === 0 && signedLinks > 0, `session JWTs: ${leaks.join(' | ') || 'none'}; signed links seen ${signedLinks}`);

  const uncalled = (Object.values(endpoints) as EndpointDefinition[]).filter((def) => {
    const re = new RegExp(`^${def.method} /api/v1${def.path.replace(/\{\w+\}/g, '[^/]+')}$`);
    return !called.some((c) => re.test(c));
  });
  record(next(), uncalled.length === 0, `never called: ${uncalled.map((d) => `${d.method} ${d.path}`).join(', ')}`);
}

/** `--only-oauth` / `--only-panels` / `--only-agents` / `--only-catalog`: one connected-apps half alone, in its own firms (for working on it). */
async function oauthOnly(which: 'oauth' | 'panels' | 'agents' | 'catalog'): Promise<void> {
  const names = { oauth: OAUTH_CHECKS, panels: PANEL_CHECKS, agents: AGENT_CHECKS, catalog: CATALOG_CHECKS }[which];
  const run = { oauth: runOauthProbe, panels: runPanelProbe, agents: runAgentProbe, catalog: runCatalogProbe }[which];
  if (!(await serverIsUp())) {
    for (const name of names) record(name, false, `no dev server at ${BASE_URL}`);
  } else {
    await run({
      baseUrl: BASE_URL, supabaseUrl: URL_, anonKey: ANON_KEY, service, record,
      fail: (name, why) => record(name, false, why),
    });
  }
  const failures = checks.filter((c) => !c.pass);
  console.log(`\n${checks.length - failures.length}/${checks.length} checks pass`);
  if (failures.length > 0) process.exit(1);
}

async function main() {
  if (process.argv.includes('--only-oauth')) return oauthOnly('oauth');
  if (process.argv.includes('--only-panels')) return oauthOnly('panels');
  if (process.argv.includes('--only-agents')) return oauthOnly('agents');
  if (process.argv.includes('--only-catalog')) return oauthOnly('catalog');
  console.log('── teardown of any prior apps-probe run ──');
  await teardown();
  console.log('── provisioning ──');
  await provision();
  try {
    if (!(await serverIsUp())) {
      const why = `no dev server at ${BASE_URL} — run \`npm run dev\` (or set PROBE_BASE_URL)`;
      for (const name of [...LIVE_CHECKS, ...AREA_CHECKS, ...API_CHECKS, ...HOOK_CHECKS, ...OAUTH_CHECKS, ...PANEL_CHECKS, ...AGENT_CHECKS, ...CATALOG_CHECKS]) {
        if (process.argv.includes('--require-live')) record(name, false, why);
        else skip(name, why);
      }
    } else {
      console.log('── the install matrix, through the handlers ──');
      await live();
      console.log('── connected apps: manifests, OAuth, delegates ──');
      await runOauthProbe({
        baseUrl: BASE_URL, supabaseUrl: URL_, anonKey: ANON_KEY, service, record,
        fail: (name, why) => (process.argv.includes('--require-live') ? record(name, false, why) : skip(name, why)),
      });
      console.log('── connected apps: panels and actions ──');
      await runPanelProbe({
        baseUrl: BASE_URL, supabaseUrl: URL_, anonKey: ANON_KEY, service, record,
        fail: (name, why) => (process.argv.includes('--require-live') ? record(name, false, why) : skip(name, why)),
      });
      console.log('── connected apps: agents and suggestions ──');
      await runAgentProbe({
        baseUrl: BASE_URL, supabaseUrl: URL_, anonKey: ANON_KEY, service, record,
        fail: (name, why) => (process.argv.includes('--require-live') ? record(name, false, why) : skip(name, why)),
      });
      console.log('── the catalog: signed catalogs, pinned digests, revocations, content packs ──');
      await runCatalogProbe({
        baseUrl: BASE_URL, supabaseUrl: URL_, anonKey: ANON_KEY, service, record,
        fail: (name, why) => (process.argv.includes('--require-live') ? record(name, false, why) : skip(name, why)),
      });
    }
  } finally {
    console.log('── teardown ──');
    await teardown();
  }
  const failures = checks.filter((c) => !c.pass);
  const skipped = checks.filter((c) => c.skipped).length;
  console.log(`\n${checks.length - failures.length}/${checks.length} checks pass${skipped ? ` (${skipped} skipped)` : ''}`);
  if (failures.length > 0) process.exit(1);
}

main().catch(async (err) => {
  console.error(err);
  try { await teardown(); await teardownOauth(service); await teardownPanels(service); await teardownAgents(service); await teardownCatalog(service); } catch { /* best effort */ }
  process.exit(1);
});
