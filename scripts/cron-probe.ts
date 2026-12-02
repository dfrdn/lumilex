import './load-env';
import './probe-websocket';
import { probeFetch } from './probe-fetch';
import { installForProbe } from './probe-install';
import { mintId } from '../lib/ids';
import * as fs from 'fs';
import * as path from 'path';
import { createClient } from '@supabase/supabase-js';
import { forEachActiveFirm } from '../lib/tenancy/fan-out';
import { createApiAppForProbe, installDeveloperApiForProbe, removeServiceAccountsForProbe } from './probe-api';
import { createEndpoint } from '../lib/webhooks/endpoints';

/**
 * Cron fan-out probe. `scripts/rls-probe.ts` proves a query cannot cross a
 * firm boundary and `scripts/storage-probe.ts` proves an object cannot; this
 * one proves the crons actually visit every firm, and that one firm's bad day
 * is not every firm's.
 *
 * Three claims, each checked a different way:
 *
 *   1. EVERY CRON FANS OUT — static: a handler that authenticates with
 *      CRON_SECRET must route through `forEachActiveFirm` /
 *      `forEachFirmWithFeature`, or be listed in ENTITY_SCOPED with the reason
 *      it doesn't (those take one entity id and resolve the firm from the row).
 *
 *   2. A SKIPPED FIRM IS VISIBLE — live: a firm without the feature comes back
 *      IN the results with a `skipped` reason. An absent firm and a firm that
 *      did nothing look identical from the outside, and that is what hid two
 *      silently-broken crons before.
 *
 *   3. ONE FIRM'S FAILURE IS ONE FIRM'S — live, with a broken fixture: one
 *      probe firm gets a `files` row whose `file_urls` holds a JSON *string*
 *      of invalid JSON, which makes `/api/file-analysis/backfill` throw for
 *      that firm and only that firm. A second probe firm with no files must
 *      still come back `ok: true`, actually run rather than skipped, in the
 *      same response. Nothing else proves per-firm isolation end to end; the
 *      unit test for `forEachActiveFirm` proves the helper, not the handlers.
 *
 *      That cron fans out over `ai_analysis`, so both isolation firms are
 *      entitled to it and registered — otherwise they are skipped before the
 *      fixture is read. Neither can reach a model: the broken firm throws in
 *      the parse, before any analysis starts, and the clean firm has nothing
 *      to analyse. The skip-visibility firm stays entitled to nothing.
 *
 *      This replaces the original vehicle, which poisoned
 *      `attendance.date_label` — dropped with the clock-in feature. Finding a
 *      new one took a catalog sweep: `date_label` was the last TEXT column
 *      holding a date among the tables the remaining crons read, and the one
 *      cron still doing a per-row write logs its insert errors and continues.
 *      What works instead is a column that is jsonb yet still reaches a
 *      `JSON.parse`: `files.file_urls` is jsonb, so Postgres rejects malformed
 *      JSON — but a jsonb SCALAR STRING is perfectly valid, comes back from
 *      supabase-js as a JS string, and so takes the handler's
 *      `typeof file_urls === 'string'` branch straight into JSON.parse. That
 *      branch exists for legacy rows; this is the shape it mishandles.
 *
 * Needs the dev server running (`npm run dev`) and CRON_SECRET in .env.local.
 *
 * Usage:
 *   npx tsx scripts/cron-probe.ts                  # static + live
 *   npx tsx scripts/cron-probe.ts --static-only    # no server, no fixtures
 *   PROBE_BASE_URL=http://127.0.0.1:3000 npx tsx scripts/cron-probe.ts
 *
 * Exits 1 on any violation.
 */

const ROOT = path.resolve(__dirname, '..');
const BASE_URL = process.env.PROBE_BASE_URL ?? 'http://localhost:3000';
const CRON_SECRET = process.env.CRON_SECRET!;
const PROBE_SLUG = 'cron-probe';
const BROKEN_SLUG = 'cron-probe-broken';
const CLEAN_SLUG = 'cron-probe-clean';
const ENTITLED_SLUG = 'cron-probe-entitled';
const AREAS_SLUG = 'cron-probe-areas';
const HOOKS_BLOCKED_SLUG = 'cron-probe-hooks-blocked';
const HOOKS_OTHER_SLUG = 'cron-probe-hooks-other';
const CONNECTED_SLUG = 'cron-probe-connected';
const PROBE_SLUGS = [PROBE_SLUG, BROKEN_SLUG, CLEAN_SLUG, ENTITLED_SLUG, AREAS_SLUG, HOOKS_BLOCKED_SLUG, HOOKS_OTHER_SLUG, CONNECTED_SLUG];
/**
 * A public https receiver the developer controls (a request bin), for the
 * one check that needs a delivery to actually succeed. Without it that check
 * SKIPs loudly: a probe cannot stand up a public https server, and safeFetch
 * will not send anywhere else. `--require-receiver` turns the skip into a
 * failure, for a run that must show a real delivery succeeding.
 */
const WEBHOOK_RECEIVER = process.env.PROBE_WEBHOOK_URL ?? '';
const REQUIRE_RECEIVER = process.argv.includes('--require-receiver');

/**
 * CRON_SECRET handlers that legitimately do not fan out: each takes one entity
 * id and resolves that row's own firm (the firm-resolution lookup pattern), so
 * there is nothing to iterate. A NEW file here needs the same justification.
 */
const ENTITY_SCOPED: Record<string, string> = {
  'app/api/deliverable-analyze/route.ts':
    'DB webhook for one deliverable; firm comes from the row (or a payload firmId that must match)',
  'app/api/matter-summary/route.ts':
    'DB trigger for one matter; firm comes from the row (or a payload firmId that must match)',
  'app/api/admin/sharepoint-sync/route.ts':
    'webhook for one file/deliverable; firm comes from the row (or a payload firmId that must match)',
  'app/api/file-analysis/auto/route.ts':
    'DB webhook for one file; firm comes from the row (or a payload firmId that must match). It reads CRON_SECRET because the webhook already sends it — the route just never checked, which left it open',
};

type Check = { name: string; pass: boolean; detail: string };
const checks: Check[] = [];

function record(name: string, pass: boolean, detail: string) {
  checks.push({ name, pass, detail });
  console.log(`${pass ? '  PASS' : '✗ FAIL'}  ${name}${pass ? '' : `  — ${detail}`}`);
}

function* walk(dir: string): Generator<string> {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) yield* walk(full);
    else if (entry.name === 'route.ts') yield full;
  }
}

// ── 1. static: every CRON_SECRET handler fans out ──────────────────

function staticFanOutCheck(): void {
  const missing: string[] = [];
  let fanned = 0;
  const exempt: string[] = [];

  for (const abs of walk(path.join(ROOT, 'app', 'api'))) {
    const rel = path.relative(ROOT, abs);
    const source = fs.readFileSync(abs, 'utf-8');
    if (!source.includes('CRON_SECRET')) continue;
    if (/forEach(ActiveFirm|FirmWithFeature)/.test(source)) { fanned++; continue; }
    if (rel in ENTITY_SCOPED) { exempt.push(rel); continue; }
    missing.push(rel);
  }

  console.log(`   ${fanned} cron handlers fan out, ${exempt.length} entity-scoped by design`);
  for (const rel of exempt) console.log(`   · ${rel} — ${ENTITY_SCOPED[rel]}`);

  record('every CRON_SECRET handler fans out per firm', missing.length === 0,
    `no fan-out and no recorded reason:\n${missing.map((m) => `      ${m}`).join('\n')}`);

  // The practice-area crons (RFC 0001 phase 0c): Corporate Secretary's
  // obligations roll forward only for firms with it installed, and the stored
  // status refreshes only the subject types whose area is installed.
  const obligations = fs.readFileSync(path.join(ROOT, 'app/api/cron/corporate-obligations/route.ts'), 'utf-8');
  record('corporate-obligations fans out over Corporate Secretary only',
    /forEachFirmWithFeature\(\s*'corporate_secretary'/.test(obligations),
    'app/api/cron/corporate-obligations/route.ts does not call forEachFirmWithFeature(\'corporate_secretary\', …)');
  const subjects = fs.readFileSync(path.join(ROOT, 'app/api/cron/subject-status/route.ts'), 'utf-8');
  record('subject-status refreshes only the installed areas, and says which it skipped',
    /SUBJECT_TYPE_FEATURE/.test(subjects) && /featureSkip\(/.test(subjects),
    'app/api/cron/subject-status/route.ts no longer narrows by SUBJECT_TYPE_FEATURE with a visible skip');

  // The webhook cron (RFC 0001 phase 1c) runs every minute and is the only
  // sender. Nothing may call it with the secret to hurry it along: that is the
  // call_app_api lesson, a credential sent by the app to itself.
  // The manifest refresh (RFC 0001 phase 2a) runs only for firms with Connected apps.
  const manifests = fs.readFileSync(path.join(ROOT, 'app/api/cron/app-manifests/route.ts'), 'utf-8');
  record('app-manifests fans out over Connected apps only',
    /forEachFirmWithFeature\(\s*'connected_apps'/.test(manifests),
    'app/api/cron/app-manifests/route.ts does not call forEachFirmWithFeature(\'connected_apps\', …)');

  // The catalog (RFC 0001 phase 3) refreshes the instance's catalogs once,
  // then visits only firms with Connected apps.
  const catalog = fs.readFileSync(path.join(ROOT, 'app/api/cron/app-catalog/route.ts'), 'utf-8');
  record('app-catalog fans out over Connected apps only',
    /forEachFirmWithFeature\(\s*'connected_apps'/.test(catalog),
    'app/api/cron/app-catalog/route.ts does not call forEachFirmWithFeature(\'connected_apps\', …)');

  const hooks = fs.readFileSync(path.join(ROOT, 'app/api/cron/app-webhooks/route.ts'), 'utf-8');
  record('app-webhooks fans out per firm', /forEachActiveFirm\(/.test(hooks), 'app/api/cron/app-webhooks/route.ts does not call forEachActiveFirm');
  const kickers: string[] = [];
  for (const dir of ['app', 'lib']) {
    const stack = [path.join(ROOT, dir)];
    while (stack.length) {
      const d = stack.pop()!;
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const full = path.join(d, e.name);
        if (e.isDirectory()) { if (e.name !== 'node_modules') stack.push(full); continue; }
        if (!/\.(ts|tsx)$/.test(e.name) || full.endsWith(path.join('app-webhooks', 'route.ts'))) continue;
        if (/['"`][^'"`\n]*\/api\/cron\/app-webhooks/.test(fs.readFileSync(full, 'utf-8'))) kickers.push(path.relative(ROOT, full));
      }
    }
  }
  record('nothing calls the webhook cron (no self-POST with the secret)', kickers.length === 0, `called from ${kickers.join(', ')}`);

  const stale = Object.keys(ENTITY_SCOPED).filter((k) => !fs.existsSync(path.join(ROOT, k)));
  if (stale.length > 0) console.warn(`Note: prune ENTITY_SCOPED entries that no longer exist: ${stale.join(', ')}`);
}

// ── 2. in-process: the fan-out helper isolates a throwing firm ──────

async function fanOutIsolationCheck(): Promise<void> {
  const visited: string[] = [];
  const results = await forEachActiveFirm(async ({ firm }) => {
    visited.push(firm.slug);
    if (firm.slug === PROBE_SLUG) throw new Error('probe: deliberate per-firm failure');
    return { ok: true };
  });

  const probe = results.find((r) => r.slug === PROBE_SLUG);
  const others = results.filter((r) => r.slug !== PROBE_SLUG);

  record('fan-out records the throwing firm as failed', probe?.ok === false && !!probe.error,
    `probe firm result: ${JSON.stringify(probe)}`);
  record('fan-out still ran every other firm', others.length > 0 && others.every((r) => r.ok),
    `other firms: ${JSON.stringify(others.map((r) => ({ slug: r.slug, ok: r.ok })))}`);
  record('fan-out visited the throwing firm and the rest', visited.length === results.length,
    `visited ${visited.join(', ')}`);
}

// ── 3. live: skip visibility and per-firm error isolation ──────────

const service = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { persistSession: false, autoRefreshToken: false },
});

async function cronFetch(pathname: string, init?: RequestInit) {
  const res = await probeFetch(`${BASE_URL}${pathname}`, {
    ...init,
    headers: { Authorization: `Bearer ${CRON_SECRET}`, 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
  });
  const text = await res.text();
  let json: Record<string, unknown> | null = null;
  try { json = JSON.parse(text); } catch { /* non-JSON body */ }
  return { status: res.status, json, text: text.slice(0, 400) };
}

type FirmRow = { firmId: string; slug: string; ok: boolean; error?: string; skipped?: string };

function firmRows(json: Record<string, unknown> | null): FirmRow[] {
  const rows = (json?.firms ?? json?.results) as FirmRow[] | undefined;
  return Array.isArray(rows) ? rows : [];
}

type ProbeFirms = { probe: string; broken: string; clean: string; entitled: string; areas: string; hooksBlocked: string; hooksOther: string; connected: string };

async function insertProbeFirm(slug: string, name: string, features: Record<string, boolean>): Promise<string> {
  const { data, error } = await service
    .from('firms')
    .insert({ slug, name, short_name: 'CRON', status: 'active', settings: { features } })
    .select('id')
    .single();
  if (error) throw new Error(`probe firm ${slug} insert failed: ${error.message}`);
  return data.id as string;
}

/**
 * Entitled and registered for `ai_analysis`, so the backfill cron's
 * feature-gated fan-out runs the firm instead of skipping it. The third level,
 * credentials, is the platform's Anthropic key — the dev server's, not ours.
 */
async function insertAiAnalysisFirm(slug: string, name: string): Promise<string> {
  const id = await insertProbeFirm(slug, name, { ai_analysis: true });
  const { error } = await service
    .from('firm_integrations')
    .insert({ firm_id: id, feature: 'ai_analysis', enabled: false });
  if (error) throw new Error(`firm_integrations insert for ${slug} failed: ${error.message}`);
  await installForProbe(service, id, 'ai_analysis', 'cron-probe');
  return id;
}

/**
 * Entitled to SharePoint and registered, with no credentials sealed: the
 * feature-gated fan-out skips it, for a different reason than a firm that was
 * never entitled. Its own fixture rather than the development firm, which a
 * bootstrapped instance does not have.
 */
async function insertEntitledFirm(slug: string, name: string): Promise<string> {
  const id = await insertProbeFirm(slug, name, { sharepoint: true });
  const { error } = await service
    .from('firm_integrations')
    .insert({ firm_id: id, feature: 'sharepoint', enabled: false });
  if (error) throw new Error(`firm_integrations insert for ${slug} failed: ${error.message}`);
  await installForProbe(service, id, 'sharepoint', 'cron-probe');
  return id;
}

/** Corporate Secretary installed and nothing else: Trademarks is off, so its marks are skipped. */
async function insertAreasFirm(slug: string, name: string): Promise<string> {
  const id = await insertProbeFirm(slug, name, { corporate_secretary: true });
  const { error } = await service
    .from('firm_integrations')
    .insert({ firm_id: id, feature: 'corporate_secretary', enabled: false });
  if (error) throw new Error(`firm_integrations insert for ${slug} failed: ${error.message}`);
  await installForProbe(service, id, 'corporate_secretary', 'cron-probe');
  return id;
}

/** Connected apps installed and nothing connected to it: the catalog cron runs it and finds nothing to do. */
async function insertConnectedFirm(slug: string, name: string): Promise<string> {
  const id = await insertProbeFirm(slug, name, { connected_apps: true });
  const { error } = await service
    .from('firm_integrations')
    .insert({ firm_id: id, feature: 'connected_apps', enabled: false });
  if (error) throw new Error(`firm_integrations insert for ${slug} failed: ${error.message}`);
  await installForProbe(service, id, 'connected_apps', 'cron-probe');
  return id;
}

async function provisionProbeFirms(): Promise<ProbeFirms> {
  return {
    // Active so the fan-out visits it; entitled to nothing so the
    // feature-gated fan-out has a reason to skip it.
    probe: await insertProbeFirm(PROBE_SLUG, 'Cron Probe Firm', {}),
    broken: await insertAiAnalysisFirm(BROKEN_SLUG, 'Cron Probe Broken Firm'),
    clean: await insertAiAnalysisFirm(CLEAN_SLUG, 'Cron Probe Clean Firm'),
    entitled: await insertEntitledFirm(ENTITLED_SLUG, 'Cron Probe Entitled Firm'),
    areas: await insertAreasFirm(AREAS_SLUG, 'Cron Probe Areas Firm'),
    hooksBlocked: await insertHooksFirm(HOOKS_BLOCKED_SLUG, 'Cron Probe Hooks Firm (blocked)'),
    hooksOther: await insertHooksFirm(HOOKS_OTHER_SLUG, 'Cron Probe Hooks Firm (other)'),
    connected: await insertConnectedFirm(CONNECTED_SLUG, 'Cron Probe Connected Firm'),
  };
}

/** The Developer API installed, nothing else: an internal app's endpoints are added by the webhook check. */
async function insertHooksFirm(slug: string, name: string): Promise<string> {
  const id = await insertProbeFirm(slug, name, {});
  await installDeveloperApiForProbe(service, id, 'cron-probe');
  return id;
}

/**
 * One firm's endpoint is on probe.localtest.me, a public name for 127.0.0.1,
 * so its delivery must end `blocked_target`; the other firm's is on the
 * developer's own receiver (PROBE_WEBHOOK_URL) and must succeed in the same
 * run. Without a receiver the other firm's app is lawyer-level and its task
 * is on a matter it is not on, so it ends `filtered` — processed in the same
 * run, with no network — and the success check is skipped.
 */
async function webhookFixtures(firms: ProbeFirms): Promise<{ blockedEndpoint: string; otherEndpoint: string; receiver: boolean }> {
  const receiver = (() => {
    try { return WEBHOOK_RECEIVER ? new URL(WEBHOOK_RECEIVER) : null; } catch { return null; }
  })();
  const setup = async (firmId: string, opts: { role: 'admin' | 'lawyer'; host: string; url: string }) => {
    const app = await createApiAppForProbe(service, firmId, {
      name: 'Cron probe hooks', role: opts.role, scopes: ['matters:read', 'tasks:read'], webhookHosts: [opts.host], eventTypes: ['task.created'],
      actorName: 'cron-probe',
    });
    const { endpoint } = await createEndpoint(firmId, app.installationId, { url: opts.url, events: ['task.created'] }, 'cron-probe');
    const matter = mintId('matter');
    let error = (await service.from('matters').insert({ notion_id: matter, name: 'Cron probe hooks matter', team_person_ids: ['cron-probe'], firm_id: firmId })).error;
    if (!error) error = (await service.from('tasks').insert({ notion_id: mintId('task'), name: 'Cron probe hooks task', matter_id: matter, firm_id: firmId })).error;
    if (error) throw new Error(`webhook fixture failed: ${error.message}`);
    return endpoint.id;
  };
  const blockedEndpoint = await setup(firms.hooksBlocked, { role: 'admin', host: 'localtest.me', url: 'https://probe.localtest.me/hook' });
  const otherEndpoint = receiver
    ? await setup(firms.hooksOther, { role: 'admin', host: receiver.hostname, url: receiver.href })
    : await setup(firms.hooksOther, { role: 'lawyer', host: 'localtest.me', url: 'https://probe.localtest.me/hook' });
  return { blockedEndpoint, otherEndpoint, receiver: !!receiver };
}

/**
 * The broken fixture. `files.file_urls` is jsonb, so it cannot hold malformed
 * JSON — but it CAN hold a jsonb scalar string, and supabase-js hands that back
 * as a JS string. `/api/file-analysis/backfill` then takes its
 * `typeof file_urls === 'string'` legacy branch and calls JSON.parse on
 * content that is not JSON, which throws. One row, one firm, no other firm's
 * data touched, and no AI work: the parse throws before any analysis starts.
 *
 * The handler's own `.neq('file_urls', '[]')` filter still selects the row.
 */
async function poisonFileUrls(firmId: string): Promise<void> {
  const id = mintId('file');
  const { error } = await service.from('files').insert({
    notion_id: id,
    name: 'Cron probe — malformed file_urls',
    file_urls: '{not-json',
    firm_id: firmId,
  });
  if (error) throw new Error(`file_urls fixture insert failed: ${error.message}`);
}

async function liveProbe(firms: ProbeFirms): Promise<void> {
  const probeFirmId = firms.probe;
  console.log('── auth ──');
  {
    const res = await probeFetch(`${BASE_URL}/api/matters/auto-archive`);
    record('cron endpoint refuses a call without CRON_SECRET', res.status === 401,
      `expected 401, got ${res.status}`);
  }

  console.log('── skip visibility (feature-gated fan-out) ──');
  {
    // A very large offset makes the per-firm work a no-op for every firm that
    // DOES have the feature, so the probe observes routing without doing work.
    const { status, json, text } = await cronFetch('/api/admin/sharepoint-backfill', {
      method: 'POST',
      body: JSON.stringify({ offset: 5_000_000, kind: 'files' }),
    });
    const rows = firmRows(json);
    const probe = rows.find((r) => r.firmId === probeFirmId);
    const entitled = rows.find((r) => r.firmId === firms.entitled);

    const { count: activeFirms } = await service
      .from('firms').select('*', { count: 'exact', head: true }).eq('status', 'active');

    record('feature-gated cron returns a row for every active firm',
      status === 200 && rows.length === (activeFirms ?? -1),
      `HTTP ${status}, ${rows.length} firm rows vs ${activeFirms} active firms — ${text}`);
    record('firm without the entitlement is present and marked skipped',
      !!probe && probe.skipped === 'not_entitled',
      probe ? `probe firm row: ${JSON.stringify(probe)}` : 'probe firm is ABSENT from the results');
    // The entitled firm has no credentials, so it is skipped too — for a
    // DIFFERENT reason. That distinction is the point: "did nothing" and "was
    // never asked" have to be tellable apart, and so do the two ways a firm can
    // be skipped.
    record('an entitled firm reports its own distinct outcome',
      !!entitled && (entitled.skipped === undefined ? entitled.ok : entitled.skipped !== probe?.skipped),
      entitled ? `entitled firm row: ${JSON.stringify(entitled)}` : 'entitled firm is absent from the results');
  }

  console.log('── practice areas: a removed area is skipped, visibly ──');
  {
    const { status, json, text } = await cronFetch('/api/cron/corporate-obligations?dryRun=1');
    const rows = firmRows(json);
    const off = rows.find((r) => r.firmId === probeFirmId);
    const on = rows.find((r) => r.firmId === firms.areas);
    record('corporate-obligations lists a firm without Corporate Secretary as skipped',
      status === 200 && !!off && off.skipped === 'not_entitled',
      off ? `HTTP ${status}; firm row: ${JSON.stringify(off)}` : `firm ABSENT — ${text}`);
    record('control: corporate-obligations runs a firm with Corporate Secretary installed',
      !!on && on.ok === true && on.skipped === undefined,
      on ? `firm row: ${JSON.stringify(on)}` : `firm ABSENT — ${text}`);
  }
  {
    const { status, json, text } = await cronFetch('/api/cron/subject-status');
    const rows = firmRows(json) as (FirmRow & { result?: { skipped?: string[] } })[];
    const areas = rows.find((r) => r.firmId === firms.areas);
    const skipped = areas?.result?.skipped ?? [];
    record('subject-status reports the removed area per type, and runs the installed one',
      status === 200 && !!areas && areas.ok
        && skipped.some((s) => s.startsWith('trademarks:'))
        && !skipped.some((s) => s.startsWith('corporate_secretary:')),
      areas ? `firm row: ${JSON.stringify(areas)}` : `firm ABSENT — ${text}`);
  }

  console.log('── the catalog: the instance once, then each firm with Connected apps ──');
  {
    const { status, json, text } = await cronFetch('/api/cron/app-catalog');
    const rows = firmRows(json);
    const off = rows.find((r) => r.firmId === probeFirmId);
    const on = rows.find((r) => r.firmId === firms.connected);
    record('app-catalog lists a firm without Connected apps as skipped',
      status === 200 && Array.isArray(json?.catalogs) && !!off && off.skipped === 'not_entitled',
      off ? `HTTP ${status}; firm row: ${JSON.stringify(off)}` : `firm ABSENT — ${text.slice(0, 300)}`);
    record('control: app-catalog runs a firm with Connected apps installed, in the same response',
      !!on && on.ok === true && on.skipped === undefined,
      on ? `firm row: ${JSON.stringify(on)}` : `firm ABSENT — ${text.slice(0, 300)}`);
  }

  console.log('── per-firm error isolation (broken fixture on one firm) ──');
  {
    await poisonFileUrls(firms.broken);
    // offset 0 so the broken firm's one poisoned row is in range. Each firm
    // entitled to ai_analysis reads its OWN first batch, so this costs
    // whatever that firm has to do — nothing for the two probe firms. If
    // another firm on this project is ever entitled and holds a real file
    // corpus, revisit: the check would start doing that firm's real backfill
    // work, model calls included, on every run.
    const { status, json, text } = await cronFetch('/api/file-analysis/backfill', {
      method: 'POST',
      body: JSON.stringify({ offset: 0 }),
    });
    const rows = firmRows(json);
    const probe = rows.find((r) => r.firmId === firms.broken);
    const clean = rows.find((r) => r.firmId === firms.clean);

    record('a firm failing does not fail the whole cron', status === 200,
      `expected 200, got ${status} — ${text}`);
    record('the broken firm is reported as failed, with its error',
      probe?.ok === false && !!probe.error,
      probe ? `probe firm row: ${JSON.stringify(probe)}` : 'probe firm is ABSENT from the results');
    // Name the failure, don't just count one: a firm that broke for some
    // unrelated reason would satisfy the check above and prove nothing about
    // the fixture we planted.
    record('the reported error is the planted parse failure',
      /JSON|token|Unexpected/i.test(probe?.error ?? ''),
      `probe firm error was: ${probe?.error ?? '(none)'}`);
    // Not skipped: a skipped row is also `ok: true`, and would prove only that
    // the fan-out never asked the firm — including when the platform has no
    // Anthropic key and every firm comes back `credentials_missing`.
    record('the other firm is still processed in the same run',
      !!clean && clean.ok === true && clean.skipped === undefined,
      clean ? `clean firm row: ${JSON.stringify(clean)}` : 'clean firm is absent from the results');
  }
  console.log('── webhooks: one firm’s blocked target is one firm’s ──');
  {
    const hooks = await webhookFixtures(firms);
    const { status, json, text } = await cronFetch('/api/cron/app-webhooks');
    const rows = firmRows(json) as (FirmRow & { result?: { skipped?: string; claimed?: number } })[];
    const none = rows.find((r) => r.firmId === probeFirmId);
    const blocked = rows.find((r) => r.firmId === firms.hooksBlocked);
    const other = rows.find((r) => r.firmId === firms.hooksOther);
    const statusOf = async (endpointId: string) => {
      const { data } = await service.from('webhook_deliveries').select('status, last_error').eq('endpoint_id', endpointId);
      return (data ?? []) as { status: string; last_error: string | null }[];
    };
    const [b, o] = await Promise.all([statusOf(hooks.blockedEndpoint), statusOf(hooks.otherEndpoint)]);
    record('the webhook cron answers for every firm (200)', status === 200 && rows.length > 0, `HTTP ${status} — ${text}`);
    record('a firm with no endpoints is in the results, skipped: no endpoints',
      !!none && none.ok && none.result?.skipped === 'no endpoints', none ? JSON.stringify(none) : 'probe firm ABSENT');
    record('a delivery to a name that resolves to 127.0.0.1 ends blocked_target, for that firm only',
      !!blocked && blocked.ok && b.length === 1 && b[0].status === 'blocked_target',
      `firm row ${JSON.stringify(blocked)}; deliveries ${JSON.stringify(b)}`);
    record('the other firm’s delivery is processed in the same run',
      !!other && other.ok && o.length === 1 && o[0].status !== 'pending' && o[0].status !== 'delivering' && o[0].status !== 'blocked_target',
      `firm row ${JSON.stringify(other)}; deliveries ${JSON.stringify(o)}`);
    if (hooks.receiver) {
      record('the other firm’s delivery to its receiver succeeds', o[0]?.status === 'succeeded', `deliveries ${JSON.stringify(o)}`);
    } else if (REQUIRE_RECEIVER) {
      record('the other firm’s delivery to its receiver succeeds', false, 'PROBE_WEBHOOK_URL is not set, and --require-receiver was given');
    } else {
      console.log('  SKIP  the other firm’s delivery to its receiver succeeds — set PROBE_WEBHOOK_URL to a public https receiver you control (--require-receiver fails instead)');
    }
  }
}

async function teardown(): Promise<void> {
  const { data: firms } = await service.from('firms').select('id').in('slug', PROBE_SLUGS);
  const ids = (firms ?? []).map((f) => f.id as string);
  if (ids.length === 0) return;
  await removeServiceAccountsForProbe(service, ids);
  for (const table of ['files', 'file_analyses', 'firm_integrations', 'audit_log', 'tasks', 'chat_channels', 'matters']) {
    const { error } = await service.from(table).delete().in('firm_id', ids);
    if (error && !/does not exist/.test(error.message)) {
      throw new Error(`teardown of ${table} failed: ${error.message}`);
    }
  }
  const { error } = await service.from('firms').delete().in('id', ids);
  if (error) throw new Error(`teardown of firms failed: ${error.message}`);
}

async function main() {
  console.log('══ cron fan-out probe ══\n');

  console.log('── static: does every cron fan out? ──');
  staticFanOutCheck();

  if (process.argv.includes('--static-only')) {
    return finish();
  }

  console.log('\n── teardown of any prior cron-probe run ──');
  await teardown();

  const firms = await provisionProbeFirms();
  console.log(`   probe firms ${PROBE_SLUG} = ${firms.probe}, ${BROKEN_SLUG} = ${firms.broken}, ${CLEAN_SLUG} = ${firms.clean}`);

  try {
    console.log('\n── in-process: forEachActiveFirm isolation over the real firms table ──');
    await fanOutIsolationCheck();

    console.log(`\n── live: ${BASE_URL} ──`);
    await liveProbe(firms);
  } finally {
    console.log('\n── teardown ──');
    await teardown();
  }

  finish();
}

function finish(): void {
  const failures = checks.filter((c) => !c.pass);
  console.log(`\n${checks.length - failures.length}/${checks.length} checks pass`);
  if (failures.length > 0) {
    console.log('\nFailures:');
    for (const f of failures) console.log(`  ✗ ${f.name}\n      ${f.detail}`);
    process.exit(1);
  }
}

main().catch(async (err) => {
  console.error(err);
  try { await teardown(); } catch { /* best effort */ }
  process.exit(1);
});
