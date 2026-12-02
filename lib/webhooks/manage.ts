import { checkEndpointInput, MAX_ENDPOINTS_PER_INSTALLATION } from './rules';
import {
  countEndpoints, createEndpoint, getDelivery, instanceHosts, queuePing, updateEndpoint,
  type WebhookDeliveryRow, type WebhookEndpointRow, type WebhookInstallation,
} from './endpoints';
import { deliverClaimed } from './deliver';
import { resolveFeature } from '@/lib/firm/features';
import { apiFeatureFor } from '@/lib/apps/api-feature';

/*
 * The checks every way of changing an endpoint shares, whoever is asking — a
 * person on the app's page, or the app itself through /api/v1. The caller has
 * already decided the caller may; these decide whether the endpoint may be.
 */

export type ManageResult<T> = { ok: true; value: T } | { ok: false; problems: string[] };

export async function createEndpointFor(
  firmId: string,
  installation: WebhookInstallation,
  input: { url: string; events: string[]; description?: string },
  createdBy: string,
): Promise<ManageResult<{ endpoint: WebhookEndpointRow; secret: string }>> {
  if (installation.status !== 'active') return { ok: false, problems: ['the app is not installed'] };
  const checked = checkEndpointInput(installation, input, await instanceHosts(firmId));
  if (!checked.ok) return { ok: false, problems: checked.problems };
  if ((await countEndpoints(firmId, installation.id)) >= MAX_ENDPOINTS_PER_INSTALLATION) {
    return { ok: false, problems: [`at most ${MAX_ENDPOINTS_PER_INSTALLATION} endpoints per app`] };
  }
  const made = await createEndpoint(firmId, installation.id, { url: checked.url, events: checked.events, description: input.description }, createdBy);
  return { ok: true, value: made };
}

export async function updateEndpointFor(
  firmId: string,
  installation: WebhookInstallation,
  endpoint: WebhookEndpointRow,
  patch: { url?: string; events?: string[]; description?: string; active?: boolean },
): Promise<ManageResult<WebhookEndpointRow>> {
  const widens = patch.url !== undefined || patch.events !== undefined || patch.active === true;
  let url: string | undefined;
  let events: string[] | undefined;
  if (widens) {
    if (installation.status !== 'active') return { ok: false, problems: ['the app is not installed'] };
    const checked = checkEndpointInput(
      installation,
      { url: patch.url ?? endpoint.url, events: patch.events ?? endpoint.events },
      await instanceHosts(firmId),
    );
    if (!checked.ok) return { ok: false, problems: checked.problems };
    if (patch.url !== undefined) url = checked.url;
    if (patch.events !== undefined) events = checked.events;
  }
  const updated = await updateEndpoint(firmId, installation.id, endpoint.id, {
    url, events, description: patch.description, active: patch.active,
  });
  return updated ? { ok: true, value: updated } : { ok: false, problems: ['not found'] };
}

/**
 * Send a ping to one endpoint now, through the same path as every delivery,
 * and answer with how it went. Tried once: a failed test is not retried, and
 * counts for nothing against the endpoint. Never for a firm whose Developer
 * API is off, whoever asks.
 */
export async function sendTestPing(
  firmId: string,
  installation: WebhookInstallation,
  endpoint: WebhookEndpointRow,
): Promise<ManageResult<WebhookDeliveryRow>> {
  if (installation.status !== 'active' || !endpoint.active) return { ok: false, problems: ['the endpoint is switched off'] };
  if (!(await resolveFeature(firmId, apiFeatureFor(installation.kind))).available) {
    return { ok: false, problems: [installation.kind === 'connected' ? 'connected apps are switched off for this firm' : 'the Developer API is switched off for this firm'] };
  }
  const { deliveryId, eventRowId } = await queuePing(firmId, endpoint.id);
  await deliverClaimed(firmId, [{ id: deliveryId, endpoint_id: endpoint.id, event_row_id: eventRowId, attempt: 1 }], Date.now() + 15_000);
  const delivery = await getDelivery(firmId, installation.id, deliveryId);
  return delivery ? { ok: true, value: delivery } : { ok: false, problems: ['not found'] };
}
