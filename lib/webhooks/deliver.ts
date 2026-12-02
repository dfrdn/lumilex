import type { SupabaseClient } from '@supabase/supabase-js';
import { getServiceDbForFirm } from '@/lib/tenancy/service-db';
import { openSecretBag } from '@/lib/firm/secrets';
import { clientForPrincipal } from '@/lib/api/v1/principal-session';
import { apiFeatureFor, type ApiFeature } from '@/lib/apps/api-feature';
import { probeFixtureTransport, safeFetch, type SafeFetchResult } from '@/lib/apps/outbound-url';
import { scopeCovers } from '@/lib/apps/scopes';
import {
  EVENT_TYPES, isEventType, isRecordlessEvent, isSentOnce, type DirectedEvent, type EventRow, type LifecycleEvent,
} from '@/lib/events/catalog';
import { createNotificationsBatch } from '@/lib/notifications';
import { classifyResponse, signedDelivery } from './send';
import { liveSecrets } from './rules';
import { DISABLED_REASON, nextAttemptAt, shouldDisable } from './backoff';
import { ENDPOINT_COLUMNS, instanceHosts, toEndpoint, toInstallation, type WebhookEndpointRow, type WebhookInstallation } from './endpoints';
import { visibleRecords } from './visibility';

/*
 * Sending one firm's due deliveries (docs/rfcs/0001-implementation-spec.md,
 * E3). Called by /api/cron/app-webhooks inside a forEachActiveFirm fan-out,
 * and by the test button for its one ping. Service role throughout: the outbox
 * is deny-by-default, and the cron has no JWT.
 *
 * Before anything is sent, each event is checked again against what is true
 * now, not what was true when it was queued:
 *
 *   - the endpoint is on, and its installation active;
 *   - the type is still one the endpoint asked for and the firm consents to,
 *     and the installation still holds its read scope;
 *   - the app can read the record, as its own service account under RLS.
 *
 * A delivery that fails any of these ends `filtered` and nothing leaves the
 * instance. Then safeFetch: a vetted, pinned connection, no redirects. A name
 * that resolves to a private address, or a URL no longer approved, ends
 * `blocked_target`. Anything but a 2xx is a failure, retried on the backoff
 * schedule until `dead` — except a test ping and `app.uninstalled`, which are
 * tried once.
 */

export interface DeliveryOutcome {
  claimed: number;
  succeeded: number;
  failed: number;
  filtered: number;
  dead: number;
  blocked: number;
  disabled: number;
  requeued: number;
}

const CONCURRENCY = 5;
/** No one send waits longer than this for its answer. */
const SEND_TIMEOUT_MS = 10_000;
/** Less than this left of the run, and a delivery waits for the next one rather than start. */
const MIN_SEND_MS = 1_000;

interface Claimed {
  id: string;
  endpoint_id: string;
  event_row_id: number;
  attempt: number;
}

type Status = 'succeeded' | 'failed' | 'filtered' | 'dead' | 'blocked_target' | 'pending';

interface Result {
  id: string;
  status: Status;
  attempt: number;
  code?: number | null;
  error?: string | null;
  ms?: number | null;
  next?: Date | null;
}

const EVENT_COLUMNS = 'id, event_id, type, resource_type, resource_id, matter_id, parent_id, changed, actor_type, occurred_at';

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return '';
  }
}

function emptyOutcome(): DeliveryOutcome {
  return { claimed: 0, succeeded: 0, failed: 0, filtered: 0, dead: 0, blocked: 0, disabled: 0, requeued: 0 };
}

async function readByIds<T>(db: SupabaseClient, table: string, columns: string, ids: (string | number)[]): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < ids.length; i += 100) {
    const { data, error } = await db.from(table).select(columns).in('id', ids.slice(i, i + 100));
    if (error) throw new Error(`${table} read failed: ${error.message}`);
    out.push(...((data ?? []) as unknown as T[]));
  }
  return out;
}

async function pool<T>(items: T[], size: number, fn: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(size, items.length) }, async () => {
      while (next < items.length) {
        const item = items[next++];
        await fn(item);
      }
    }),
  );
}

function failure(row: Claimed, now: Date, code: number | null, error: string, ms: number | null, terminal?: 'blocked_target'): Result {
  if (terminal) return { id: row.id, status: terminal, attempt: row.attempt, code, error, ms };
  const next = nextAttemptAt(row.attempt, now);
  return { id: row.id, status: next ? 'failed' : 'dead', attempt: row.attempt, code, error, ms, next };
}

async function notifyDisabled(firmId: string, installation: WebhookInstallation, endpoint: WebhookEndpointRow, db: SupabaseClient) {
  const { data } = await db.from('team').select('person_id').eq('active', true).eq('role', 'partner');
  const recipients = new Set<string>(((data ?? []) as { person_id: string }[]).map((r) => r.person_id));
  if (installation.installedBy && !installation.installedBy.startsWith('svc-')) recipients.add(installation.installedBy);
  if (!endpoint.createdBy.startsWith('svc-')) recipients.add(endpoint.createdBy);
  let host = endpoint.url;
  try { host = new URL(endpoint.url).hostname; } catch { /* keep the URL */ }
  await createNotificationsBatch(
    [...recipients].map((person_id) => ({
      person_id,
      type: 'app_change' as const,
      title: `A webhook to ${host} was switched off`,
      body: 'It kept failing. Nothing more is sent to it until someone turns it back on from the app’s page.',
      href: `/dashboard/apps/${installation.appId}`,
      entity_id: installation.appId,
    })),
    firmId,
  );
}

/**
 * Send a batch of claimed deliveries. Rows past `deadline` go back to the
 * queue untouched (their attempt uncounted) for the next run, and no send
 * outlives it: each request's own deadline is what is left of the run's.
 * Every outcome is written as soon as it is known, so a run cut short keeps
 * what it already sent.
 */
/**
 * `featuresOff`: the switches that are off for this firm (the Developer API,
 * Connected apps). The apps riding on one wait in the queue; the cron passes
 * it, and a test ping has already checked its own app's switch.
 */
export async function deliverClaimed(
  firmId: string,
  rows: Claimed[],
  deadline: number,
  featuresOff: ReadonlySet<ApiFeature> = new Set(),
): Promise<DeliveryOutcome> {
  const outcome = emptyOutcome();
  outcome.claimed = rows.length;
  if (rows.length === 0) return outcome;
  const db = getServiceDbForFirm(firmId);
  const now = new Date();

  const endpoints = new Map(
    (await readByIds<Record<string, unknown>>(db, 'webhook_endpoints', `${ENDPOINT_COLUMNS}, secret_enc`, [...new Set(rows.map((r) => r.endpoint_id))]))
      .map((r) => [r.id as string, { row: toEndpoint(r), secretEnc: r.secret_enc as string }]),
  );
  const installations = new Map(
    (await readByIds<Record<string, unknown>>(
      db, 'app_installations',
      'id, app_id, kind, status, granted_scopes, webhook_hosts, event_types, service_account_id, installed_by, installed_at',
      [...new Set([...endpoints.values()].map((e) => e.row.installationId))],
    )).map((r) => [r.id as string, toInstallation(r)]),
  );
  const events = new Map(
    (await readByIds<EventRow & { id: number }>(db, 'app_events', EVENT_COLUMNS, [...new Set(rows.map((r) => r.event_row_id))]))
      .map((e) => [Number(e.id), e]),
  );
  const accounts = new Map(
    (await readByIds<{ id: string; auth_user_id: string; active: boolean }>(
      db, 'service_accounts', 'id, auth_user_id, active',
      [...new Set([...installations.values()].map((i) => i.serviceAccountId).filter((x): x is string => !!x))],
    )).map((a) => [a.id, a]),
  );
  const forbidden = await instanceHosts(firmId);

  const settle = async (r: Result) => {
    const update: Record<string, unknown> = { status: r.status, attempt: r.attempt };
    if (r.status !== 'pending') {
      update.last_status_code = r.code ?? null;
      update.last_error = r.error ? r.error.slice(0, 500) : null;
      update.response_ms = r.ms ?? null;
    }
    if (r.status === 'failed' && r.next) update.next_attempt_at = r.next.toISOString();
    if (r.status === 'pending') update.next_attempt_at = new Date().toISOString();
    const { error } = await db.from('webhook_deliveries').update(update).eq('id', r.id);
    if (error) console.error('[webhooks] delivery update failed:', error.message);
    if (r.status === 'succeeded') outcome.succeeded++;
    else if (r.status === 'failed') outcome.failed++;
    else if (r.status === 'filtered') outcome.filtered++;
    else if (r.status === 'dead') outcome.dead++;
    else if (r.status === 'blocked_target') outcome.blocked++;
    else outcome.requeued++;
  };
  /** Back in the queue as if never claimed. */
  const requeue = (row: Claimed): Result => ({ id: row.id, status: 'pending', attempt: Math.max(0, row.attempt - 1) });

  const groups = new Map<string, Claimed[]>();
  for (const r of rows) {
    if (!groups.has(r.endpoint_id)) groups.set(r.endpoint_id, []);
    groups.get(r.endpoint_id)!.push(r);
  }

  for (const [endpointId, group] of groups) {
    const endpoint = endpoints.get(endpointId);
    const installation = endpoint ? installations.get(endpoint.row.installationId) : undefined;
    if (!endpoint || !installation) {
      for (const r of group) await settle({ id: r.id, status: 'dead', attempt: r.attempt, error: 'the endpoint or its app is gone' });
      continue;
    }
    // Switched off since it was claimed, or what the app rides on is off: its
    // queue waits for it to come back on. A suspended app is still told that
    // it was suspended, and nothing else.
    const suspended = installation.status === 'suspended';
    if (!endpoint.row.active || (installation.status !== 'active' && !suspended) || featuresOff.has(apiFeatureFor(installation.kind))) {
      for (const r of group) await settle(requeue(r));
      continue;
    }

    // What the app may still be told about.
    const sendable: { row: Claimed; event: EventRow & { id: number } }[] = [];
    for (const r of group) {
      const event = events.get(Number(r.event_row_id));
      if (!event) { await settle({ id: r.id, status: 'filtered', attempt: r.attempt, error: 'the event is gone' }); continue; }
      if (suspended && event.type !== 'app.suspended') { await settle(requeue(r)); continue; }
      // A ping, or news about the app itself, sent only to its own endpoints.
      if (isRecordlessEvent(event.type)) { sendable.push({ row: r, event }); continue; }
      const consented = isEventType(event.type)
        && endpoint.row.events.includes(event.type)
        && installation.eventTypes.includes(event.type)
        && scopeCovers(installation.grantedScopes, EVENT_TYPES[event.type]);
      if (!consented) { await settle({ id: r.id, status: 'filtered', attempt: r.attempt, error: 'no longer consented' }); continue; }
      sendable.push({ row: r, event });
    }

    const account = installation.serviceAccountId ? accounts.get(installation.serviceAccountId) : undefined;
    const needsRead = sendable.filter((s) => !isRecordlessEvent(s.event.type));
    let visible = new Set<string>();
    if (needsRead.length > 0) {
      const principal = account?.active
        ? await clientForPrincipal(firmId, { id: account.id, authUserId: account.auth_user_id }).catch(() => null)
        : null;
      if (!principal) {
        for (const s of needsRead) await settle(failure(s.row, now, null, 'could not act as the app’s account', null));
        sendable.splice(0, sendable.length, ...sendable.filter((s) => isRecordlessEvent(s.event.type)));
      } else {
        visible = await visibleRecords(principal, needsRead.map((s) => ({ object: s.event.resource_type, id: s.event.resource_id })));
      }
    }

    let secrets: string[] = [];
    try {
      secrets = liveSecrets(openSecretBag(endpoint.secretEnc), now);
    } catch {
      secrets = [];
    }
    // The endpoint's health is the run's: any delivery that got through is a
    // success, and a run of nothing but failures is one failure however many
    // it sent. A test ping counts toward neither, and is tried once.
    const h = { ok: 0, failed: 0 };

    await pool(sendable, CONCURRENCY, async ({ row, event }) => {
      const once = isSentOnce(event.type);
      const recordless = isRecordlessEvent(event.type);
      const fail = (code: number | null, error: string, ms: number | null, terminal?: 'blocked_target'): Result =>
        once && !terminal
          ? { id: row.id, status: 'dead', attempt: row.attempt, code, error, ms }
          : failure(row, now, code, error, ms, terminal);
      if (!recordless && !visible.has(`${event.resource_type}:${event.resource_id}`)) {
        await settle({ id: row.id, status: 'filtered', attempt: row.attempt, error: 'the app cannot read the record' });
        return;
      }
      const left = deadline - Date.now();
      if (left < MIN_SEND_MS) {
        await settle(requeue(row));
        return;
      }
      if (secrets.length === 0) {
        await settle(fail(null, 'the endpoint secret could not be opened', null));
        if (!once) h.failed++;
        return;
      }
      const { body, headers } = signedDelivery(secrets, row.id, event, installation.id, Math.floor(Date.now() / 1000));
      const res: SafeFetchResult = await safeFetch(
        endpoint.row.url,
        { method: 'POST', headers, body },
        {
          allowedHosts: installation.webhookHosts,
          instanceHosts: forbidden,
          timeoutMs: Math.min(SEND_TIMEOUT_MS, left),
          ...(probeFixtureTransport(hostOf(endpoint.row.url)) ?? {}),
        },
      );
      const verdict = classifyResponse(res);
      if (verdict.outcome === 'succeeded') {
        await settle({ id: row.id, status: 'succeeded', attempt: row.attempt, code: verdict.code, error: null, ms: verdict.ms });
        if (!once) h.ok++;
      } else {
        await settle(fail(verdict.code, verdict.error, verdict.ms, verdict.outcome === 'blocked_target' ? 'blocked_target' : undefined));
        if (!once) h.failed++;
      }
    });

    if (h.ok > 0 || h.failed > 0) await recordRun(firmId, db, installation, endpoint.row, h.ok > 0, now, outcome);
  }
  return outcome;
}

/** Count one run against the endpoint, in the row itself, and switch it off when the rule says so. */
async function recordRun(
  firmId: string,
  db: SupabaseClient,
  installation: WebhookInstallation,
  endpoint: WebhookEndpointRow,
  succeeded: boolean,
  now: Date,
  outcome: DeliveryOutcome,
): Promise<void> {
  const { data, error } = await db.rpc('record_webhook_run', { p_firm_id: firmId, p_endpoint_id: endpoint.id, p_succeeded: succeeded });
  if (error) {
    console.error('[webhooks] record_webhook_run failed:', error.message);
    return;
  }
  const row = ((data ?? []) as { consecutive_failures: number; failing_since: string | null; active: boolean }[])[0];
  if (succeeded || !row?.active) return;
  if (!shouldDisable({ consecutiveFailures: row.consecutive_failures, failingSince: row.failing_since }, now)) return;
  const { data: switched } = await db.from('webhook_endpoints')
    .update({ active: false, disabled_reason: DISABLED_REASON.failing })
    .eq('id', endpoint.id).eq('active', true).select('id');
  if ((switched ?? []).length === 0) return;
  outcome.disabled++;
  await notifyDisabled(firmId, installation, endpoint, db);
}

/** Claim and send this firm's due deliveries, 50 at a time, until none are due or the deadline. */
export async function deliverDue(firmId: string, deadline: number, featuresOff: ReadonlySet<ApiFeature> = new Set()): Promise<DeliveryOutcome> {
  const db = getServiceDbForFirm(firmId);
  const total = emptyOutcome();
  while (Date.now() < deadline) {
    const { data, error } = await db.rpc('claim_webhook_deliveries', { p_firm_id: firmId, p_limit: 50 });
    if (error) throw new Error(`claim_webhook_deliveries failed: ${error.message}`);
    const claimed = (data ?? []) as Claimed[];
    if (claimed.length === 0) break;
    const o = await deliverClaimed(firmId, claimed, deadline, featuresOff);
    for (const k of Object.keys(total) as (keyof DeliveryOutcome)[]) total[k] += o[k];
    if (claimed.length < 50) break;
  }
  return total;
}

/**
 * Tell one installation's endpoints something about the app itself
 * (`app.reconsent_required`, `app.uninstalled`). The outbox row names the
 * installation, so fan-out queues it for that app's endpoints and no other's.
 * With `sendNowMs`, its deliveries are sent at once, within that long, rather
 * than left for the cron: what removing an app does before its endpoints go
 * off. Returns how many endpoints it was queued for.
 */
export async function emitLifecycleEvent(
  firmId: string,
  installationId: string,
  type: LifecycleEvent,
  sendNowMs?: number,
): Promise<number> {
  const db = getServiceDbForFirm(firmId);
  const { data: event, error } = await db
    .from('app_events')
    .insert({ firm_id: firmId, type, resource_type: 'installation', resource_id: installationId, installation_id: installationId, actor_type: 'system' })
    .select('id')
    .single();
  if (error) throw new Error(`app_events insert failed: ${error.message}`);
  if (sendNowMs === undefined) {
    const { count } = await db.from('webhook_deliveries').select('id', { count: 'exact', head: true }).eq('event_row_id', event.id);
    return count ?? 0;
  }
  const { data: claimed, error: claimError } = await db
    .from('webhook_deliveries')
    .update({ status: 'delivering', attempt: 1, last_attempt_at: new Date().toISOString() })
    .eq('event_row_id', event.id)
    .eq('status', 'pending')
    .select('id, endpoint_id, event_row_id, attempt');
  if (claimError) throw new Error(`webhook_deliveries claim failed: ${claimError.message}`);
  const rows = (claimed ?? []) as Claimed[];
  await deliverClaimed(firmId, rows, Date.now() + sendNowMs);
  return rows.length;
}

/**
 * Tell one installation's endpoints the answer to something it did
 * (`proposal.decided`): an outbox row naming the installation, so fan-out
 * queues it for that app's endpoints and no other's, sent by the cron like any
 * event. The actor is a kind, never who decided.
 */
export async function emitDirectedEvent(
  firmId: string,
  installationId: string,
  type: DirectedEvent,
  record: { object: string; id: string; matterId: string | null },
  changed: Record<string, { from: string | null; to: string | null }>,
): Promise<void> {
  const { error } = await getServiceDbForFirm(firmId)
    .from('app_events')
    .insert({
      firm_id: firmId, type, resource_type: record.object, resource_id: record.id, matter_id: record.matterId,
      changed, installation_id: installationId, actor_type: 'human',
    });
  if (error) throw new Error(`app_events insert failed: ${error.message}`);
}

/** Whether a firm has any endpoint switched on: a firm with none is skipped by the cron. */
export async function hasActiveEndpoints(firmId: string): Promise<boolean> {
  const { count, error } = await getServiceDbForFirm(firmId)
    .from('webhook_endpoints').select('id', { count: 'exact', head: true }).eq('active', true);
  if (error) throw new Error(`webhook_endpoints count failed: ${error.message}`);
  return (count ?? 0) > 0;
}

/**
 * Remove what is past keeping: events after 30 days (their deliveries go with
 * them), API usage after 35, idempotency keys and shared rate-limit windows
 * after a day, and client-assertion ids once the assertion they name has
 * expired.
 */
export async function pruneAppTables(firmId: string): Promise<{ events: number; usage: number; idempotency: number; assertions: number; rateLimits: number }> {
  const db = getServiceDbForFirm(firmId);
  const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
  const day = 24 * 60 * 60 * 1000;
  const [events, usage, idem, jtis, limits] = await Promise.all([
    db.from('app_events').delete({ count: 'exact' }).lt('occurred_at', ago(30 * day)),
    db.from('api_usage_minute').delete({ count: 'exact' }).lt('minute', ago(35 * day)),
    db.from('api_idempotency_keys').delete({ count: 'exact' }).lt('created_at', ago(day)),
    db.from('oauth_assertion_jtis').delete({ count: 'exact' }).lt('expires_at', ago(0)),
    db.from('rate_limit_ledger').delete({ count: 'exact' }).lt('window_start', ago(day)),
  ]);
  for (const r of [events, usage, idem, jtis, limits]) if (r.error) throw new Error(`prune failed: ${r.error.message}`);
  return {
    events: events.count ?? 0,
    usage: usage.count ?? 0,
    idempotency: idem.count ?? 0,
    assertions: jtis.count ?? 0,
    rateLimits: limits.count ?? 0,
  };
}
