import { getServiceDbForFirm } from '@/lib/tenancy/service-db';
import { openSecretBag, sealSecretBag } from '@/lib/firm/secrets';
import { appBaseUrlOrNull } from '@/lib/app-url';
import { PING_EVENT } from '@/lib/events/catalog';
import { newWebhookSecret } from './sign';
import { SECRET_OVERLAP_HOURS } from './rules';

/*
 * An installation's webhook endpoints and their deliveries, read and written
 * through the firm-scoped service client after the caller is decided — a
 * person on /dashboard/apps (lib/webhooks/rules.ts) or the app itself through
 * /api/v1 with `webhooks:manage`. Every query names the installation, so an
 * app reaches only its own endpoints, and another installation's id reads as
 * absent.
 *
 * The secret is sealed with INTEGRATION_CREDS_KEY and returned once, by the
 * call that makes or rotates it.
 */

export interface WebhookInstallation {
  id: string;
  appId: string;
  kind: string;
  status: string;
  grantedScopes: string[];
  webhookHosts: string[];
  eventTypes: string[];
  serviceAccountId: string | null;
  installedBy: string | null;
  installedAt: string;
}

export interface WebhookEndpointRow {
  id: string;
  installationId: string;
  url: string;
  events: string[];
  description: string;
  active: boolean;
  disabledReason: string | null;
  consecutiveFailures: number;
  failingSince: string | null;
  lastSuccessAt: string | null;
  createdAt: string;
  createdBy: string;
}

export interface WebhookDeliveryRow {
  id: string;
  endpointId: string;
  /** The outbox row: the delivery list's keyset key, newest first. */
  eventRowId: number;
  eventId: string;
  eventType: string;
  /** The record the event is about: what a log is narrowed by (lib/webhooks/visibility.ts). */
  resourceType: string;
  resourceId: string;
  status: string;
  attempt: number;
  nextAttemptAt: string;
  lastStatusCode: number | null;
  lastError: string | null;
  lastAttemptAt: string | null;
  responseMs: number | null;
  createdAt: string;
}

const INSTALLATION_COLUMNS = 'id, app_id, kind, status, granted_scopes, webhook_hosts, event_types, service_account_id, installed_by, installed_at';
export const ENDPOINT_COLUMNS = 'id, installation_id, url, events, description, active, disabled_reason, consecutive_failures, failing_since, last_success_at, created_at, created_by';
const DELIVERY_COLUMNS = 'id, endpoint_id, event_row_id, status, attempt, next_attempt_at, last_status_code, last_error, last_attempt_at, response_ms, created_at, app_events(event_id, type, resource_type, resource_id)';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function toInstallation(r: Record<string, unknown>): WebhookInstallation {
  return {
    id: r.id as string,
    appId: r.app_id as string,
    kind: r.kind as string,
    status: r.status as string,
    grantedScopes: (r.granted_scopes as string[] | null) ?? [],
    webhookHosts: (r.webhook_hosts as string[] | null) ?? [],
    eventTypes: (r.event_types as string[] | null) ?? [],
    serviceAccountId: (r.service_account_id as string | null) ?? null,
    installedBy: (r.installed_by as string | null) ?? null,
    installedAt: r.installed_at as string,
  };
}

export function toEndpoint(r: Record<string, unknown>): WebhookEndpointRow {
  return {
    id: r.id as string,
    installationId: r.installation_id as string,
    url: r.url as string,
    events: (r.events as string[]) ?? [],
    description: (r.description as string | null) ?? '',
    active: r.active === true,
    disabledReason: (r.disabled_reason as string | null) ?? null,
    consecutiveFailures: (r.consecutive_failures as number | null) ?? 0,
    failingSince: (r.failing_since as string | null) ?? null,
    lastSuccessAt: (r.last_success_at as string | null) ?? null,
    createdAt: r.created_at as string,
    createdBy: r.created_by as string,
  };
}

function toDelivery(r: Record<string, unknown>): WebhookDeliveryRow {
  const event = (Array.isArray(r.app_events) ? r.app_events[0] : r.app_events) as
    { event_id?: string; type?: string; resource_type?: string; resource_id?: string } | null;
  return {
    id: r.id as string,
    endpointId: r.endpoint_id as string,
    eventRowId: Number(r.event_row_id),
    eventId: event?.event_id ? `evt_${event.event_id}` : '',
    eventType: event?.type ?? '',
    resourceType: event?.resource_type ?? '',
    resourceId: event?.resource_id ?? '',
    status: r.status as string,
    attempt: (r.attempt as number | null) ?? 0,
    nextAttemptAt: r.next_attempt_at as string,
    lastStatusCode: (r.last_status_code as number | null) ?? null,
    lastError: (r.last_error as string | null) ?? null,
    lastAttemptAt: (r.last_attempt_at as string | null) ?? null,
    responseMs: (r.response_ms as number | null) ?? null,
    createdAt: r.created_at as string,
  };
}

/** The installation a webhook route names, in this firm only. */
export async function loadWebhookInstallation(firmId: string, installationId: string): Promise<WebhookInstallation | null> {
  if (!UUID.test(installationId)) return null;
  const { data, error } = await getServiceDbForFirm(firmId)
    .from('app_installations').select(INSTALLATION_COLUMNS).eq('id', installationId).maybeSingle();
  if (error) throw new Error(`app_installations read failed: ${error.message}`);
  return data ? toInstallation(data as Record<string, unknown>) : null;
}

/** The platform's own hostname and every firm's mapped host: never a webhook target. */
export async function instanceHosts(firmId: string): Promise<string[]> {
  const hosts: string[] = [];
  const base = appBaseUrlOrNull();
  if (base) {
    try { hosts.push(new URL(base).hostname.toLowerCase()); } catch { /* not a URL: nothing to add */ }
  }
  const { data, error } = await getServiceDbForFirm(firmId).from('firm_domains').select('domain');
  if (error) throw new Error(`firm_domains read failed: ${error.message}`);
  for (const d of data ?? []) hosts.push(String((d as { domain: string }).domain).toLowerCase());
  return hosts;
}

export async function listEndpoints(firmId: string, installationId: string): Promise<WebhookEndpointRow[]> {
  const { data, error } = await getServiceDbForFirm(firmId)
    .from('webhook_endpoints').select(ENDPOINT_COLUMNS).eq('installation_id', installationId).order('created_at', { ascending: true });
  if (error) throw new Error(`webhook_endpoints read failed: ${error.message}`);
  return (data ?? []).map((r) => toEndpoint(r as Record<string, unknown>));
}

export async function getEndpoint(firmId: string, installationId: string, endpointId: string): Promise<WebhookEndpointRow | null> {
  if (!UUID.test(endpointId)) return null;
  const { data, error } = await getServiceDbForFirm(firmId)
    .from('webhook_endpoints').select(ENDPOINT_COLUMNS).eq('installation_id', installationId).eq('id', endpointId).maybeSingle();
  if (error) throw new Error(`webhook_endpoints read failed: ${error.message}`);
  return data ? toEndpoint(data as Record<string, unknown>) : null;
}

export async function countEndpoints(firmId: string, installationId: string): Promise<number> {
  const { count, error } = await getServiceDbForFirm(firmId)
    .from('webhook_endpoints').select('id', { count: 'exact', head: true }).eq('installation_id', installationId);
  if (error) throw new Error(`webhook_endpoints count failed: ${error.message}`);
  return count ?? 0;
}

/** Make an endpoint. The secret is in this result once. */
export async function createEndpoint(
  firmId: string,
  installationId: string,
  input: { url: string; events: string[]; description?: string },
  createdBy: string,
): Promise<{ endpoint: WebhookEndpointRow; secret: string }> {
  const secret = newWebhookSecret();
  const { data, error } = await getServiceDbForFirm(firmId)
    .from('webhook_endpoints')
    .insert({
      firm_id: firmId,
      installation_id: installationId,
      url: input.url,
      events: input.events,
      description: input.description ?? '',
      secret_enc: sealSecretBag({ current: secret }),
      created_by: createdBy,
    })
    .select(ENDPOINT_COLUMNS)
    .single();
  if (error) throw new Error(`webhook_endpoints insert failed: ${error.message}`);
  return { endpoint: toEndpoint(data as Record<string, unknown>), secret };
}

/** Change an endpoint. Switching one back on clears its failing: it starts afresh. */
export async function updateEndpoint(
  firmId: string,
  installationId: string,
  endpointId: string,
  patch: { url?: string; events?: string[]; description?: string; active?: boolean },
): Promise<WebhookEndpointRow | null> {
  const update: Record<string, unknown> = {};
  if (patch.url !== undefined) update.url = patch.url;
  if (patch.events !== undefined) update.events = patch.events;
  if (patch.description !== undefined) update.description = patch.description;
  if (patch.active !== undefined) {
    update.active = patch.active;
    if (patch.active) {
      update.disabled_reason = null;
      update.consecutive_failures = 0;
      update.failing_since = null;
    } else {
      update.disabled_reason = 'Switched off by hand.';
    }
  }
  const { data, error } = await getServiceDbForFirm(firmId)
    .from('webhook_endpoints').update(update).eq('installation_id', installationId).eq('id', endpointId)
    .select(ENDPOINT_COLUMNS).maybeSingle();
  if (error) throw new Error(`webhook_endpoints update failed: ${error.message}`);
  return data ? toEndpoint(data as Record<string, unknown>) : null;
}

export async function deleteEndpoint(firmId: string, installationId: string, endpointId: string): Promise<boolean> {
  if (!UUID.test(endpointId)) return false;
  const { data, error } = await getServiceDbForFirm(firmId)
    .from('webhook_endpoints').delete().eq('installation_id', installationId).eq('id', endpointId).select('id');
  if (error) throw new Error(`webhook_endpoints delete failed: ${error.message}`);
  return (data ?? []).length > 0;
}

/**
 * A new secret. With `overlap`, the old one keeps signing beside it for a
 * day, so a receiver can switch without dropping a delivery; without, it
 * stops at once.
 */
export async function rotateSecret(
  firmId: string,
  installationId: string,
  endpointId: string,
  overlap: boolean,
): Promise<{ secret: string; previousUntil: string | null } | null> {
  if (!UUID.test(endpointId)) return null;
  const db = getServiceDbForFirm(firmId);
  const { data, error } = await db
    .from('webhook_endpoints').select('secret_enc').eq('installation_id', installationId).eq('id', endpointId).maybeSingle();
  if (error) throw new Error(`webhook_endpoints read failed: ${error.message}`);
  if (!data) return null;
  const old = openSecretBag(data.secret_enc as string);
  const secret = newWebhookSecret();
  const previousUntil = overlap ? new Date(Date.now() + SECRET_OVERLAP_HOURS * 3_600_000).toISOString() : null;
  const bag: Record<string, string> = { current: secret };
  if (previousUntil && old.current) {
    bag.previous = old.current;
    bag.previousUntil = previousUntil;
  }
  const { error: updateError } = await db
    .from('webhook_endpoints').update({ secret_enc: sealSecretBag(bag) }).eq('installation_id', installationId).eq('id', endpointId);
  if (updateError) throw new Error(`webhook_endpoints update failed: ${updateError.message}`);
  return { secret, previousUntil };
}

/**
 * An endpoint's deliveries, newest first. Keyed on the outbox row, which is
 * unique per endpoint: `before` is the last row of the previous page.
 */
export async function listDeliveries(
  firmId: string,
  endpointId: string,
  opts: { limit: number; before?: number | null },
): Promise<WebhookDeliveryRow[]> {
  let q = getServiceDbForFirm(firmId)
    .from('webhook_deliveries').select(DELIVERY_COLUMNS).eq('endpoint_id', endpointId)
    .order('event_row_id', { ascending: false }).limit(opts.limit);
  if (opts.before !== null && opts.before !== undefined) q = q.lt('event_row_id', opts.before);
  const { data, error } = await q;
  if (error) throw new Error(`webhook_deliveries read failed: ${error.message}`);
  return (data ?? []).map((r) => toDelivery(r as Record<string, unknown>));
}

/** One delivery, when it belongs to one of this installation's endpoints. */
export async function getDelivery(firmId: string, installationId: string, deliveryId: string): Promise<WebhookDeliveryRow | null> {
  if (!UUID.test(deliveryId)) return null;
  const db = getServiceDbForFirm(firmId);
  const { data, error } = await db.from('webhook_deliveries').select(DELIVERY_COLUMNS).eq('id', deliveryId).maybeSingle();
  if (error) throw new Error(`webhook_deliveries read failed: ${error.message}`);
  if (!data) return null;
  const delivery = toDelivery(data as Record<string, unknown>);
  return (await getEndpoint(firmId, installationId, delivery.endpointId)) ? delivery : null;
}

/** Queue a delivery again, from its first attempt. The same webhook-id goes out, so a receiver dedupes it. */
export async function redeliver(firmId: string, deliveryId: string): Promise<WebhookDeliveryRow | null> {
  const { data, error } = await getServiceDbForFirm(firmId)
    .from('webhook_deliveries')
    .update({ status: 'pending', attempt: 0, next_attempt_at: new Date().toISOString(), last_error: null })
    .eq('id', deliveryId)
    .neq('status', 'delivering')
    .select(DELIVERY_COLUMNS)
    .maybeSingle();
  if (error) throw new Error(`webhook_deliveries update failed: ${error.message}`);
  return data ? toDelivery(data as Record<string, unknown>) : null;
}

/** A ping for one endpoint: an outbox row only it is sent, delivered by the caller. */
export async function queuePing(firmId: string, endpointId: string): Promise<{ deliveryId: string; eventRowId: number }> {
  const db = getServiceDbForFirm(firmId);
  const { data: event, error } = await db
    .from('app_events')
    .insert({ firm_id: firmId, type: PING_EVENT, resource_type: 'endpoint', resource_id: endpointId, actor_type: 'system' })
    .select('id')
    .single();
  if (error) throw new Error(`app_events insert failed: ${error.message}`);
  const { data: delivery, error: deliveryError } = await db
    .from('webhook_deliveries')
    .insert({ firm_id: firmId, endpoint_id: endpointId, event_row_id: event.id, status: 'delivering', attempt: 1, last_attempt_at: new Date().toISOString() })
    .select('id')
    .single();
  if (deliveryError) throw new Error(`webhook_deliveries insert failed: ${deliveryError.message}`);
  return { deliveryId: delivery.id as string, eventRowId: event.id as number };
}
