import { z } from 'zod';
import { EVENT_OBJECTS, EVENT_TYPE_NAMES, type EventType } from '@/lib/events/catalog';
import { SCOPES } from '@/lib/apps/scopes';
import type { WebhookDeliveryRow, WebhookEndpointRow } from '@/lib/webhooks/endpoints';

/*
 * The webhook and event shapes of /api/v1 (docs/rfcs/0001-implementation-spec.md,
 * E4). An endpoint's secret is never in its DTO: it is returned once, beside
 * it, by the call that makes or rotates it.
 */

const eventType = z.enum(EVENT_TYPE_NAMES as [EventType, ...EventType[]]);

export const DELIVERY_STATUSES = ['pending', 'delivering', 'succeeded', 'failed', 'filtered', 'dead', 'blocked_target'] as const;

export const webhookEndpointSchema = z.object({
  object: z.literal('webhook_endpoint'),
  id: z.string(),
  url: z.string(),
  events: z.array(eventType),
  description: z.string(),
  active: z.boolean(),
  disabled_reason: z.string().nullable(),
  consecutive_failures: z.number().int(),
  last_success_at: z.string().nullable(),
  created_at: z.string(),
});
export type WebhookEndpointDto = z.infer<typeof webhookEndpointSchema>;

export function toEndpointDto(e: WebhookEndpointRow): WebhookEndpointDto {
  return {
    object: 'webhook_endpoint',
    id: e.id,
    url: e.url,
    events: e.events.filter((t): t is EventType => (EVENT_TYPE_NAMES as string[]).includes(t)),
    description: e.description,
    active: e.active,
    disabled_reason: e.disabledReason,
    consecutive_failures: e.consecutiveFailures,
    last_success_at: e.lastSuccessAt,
    created_at: e.createdAt,
  };
}

export const webhookEndpointWithSecretSchema = webhookEndpointSchema.extend({
  secret: z.string().describe('The signing secret, shown this once. Lumilex keeps it sealed and never returns it again.'),
});

export const webhookSecretSchema = z.object({
  object: z.literal('webhook_secret'),
  endpoint_id: z.string(),
  secret: z.string(),
  previous_valid_until: z.string().nullable().describe('Until when the previous secret also signs, or null when it stopped at once'),
});

export const endpointCreateSchema = z.object({
  url: z.string().min(1).max(2000),
  events: z.array(z.string().max(64)).min(1).max(32),
  description: z.string().trim().max(200).optional(),
});

export const endpointUpdateSchema = z.object({
  url: z.string().min(1).max(2000).optional(),
  events: z.array(z.string().max(64)).min(1).max(32).optional(),
  description: z.string().trim().max(200).optional(),
  active: z.boolean().optional(),
}).refine((b) => Object.keys(b).length > 0, 'nothing to change');

export const rotateSchema = z.object({
  overlap: z.boolean().optional().describe('Keep the old secret signing beside the new one for 24 hours (default true)'),
});

export const webhookDeliverySchema = z.object({
  object: z.literal('webhook_delivery'),
  id: z.string().describe('The webhook-id header carries this, as msg_<id>'),
  endpoint_id: z.string(),
  event_id: z.string(),
  event_type: z.string(),
  status: z.enum(DELIVERY_STATUSES),
  attempt: z.number().int(),
  next_attempt_at: z.string(),
  last_status_code: z.number().int().nullable(),
  last_error: z.string().nullable(),
  last_attempt_at: z.string().nullable(),
  response_ms: z.number().int().nullable(),
  created_at: z.string(),
});
export type WebhookDeliveryDto = z.infer<typeof webhookDeliverySchema>;

export function toDeliveryDto(d: WebhookDeliveryRow): WebhookDeliveryDto {
  return {
    object: 'webhook_delivery',
    id: d.id,
    endpoint_id: d.endpointId,
    event_id: d.eventId,
    event_type: d.eventType,
    status: (DELIVERY_STATUSES as readonly string[]).includes(d.status) ? (d.status as WebhookDeliveryDto['status']) : 'pending',
    attempt: d.attempt,
    next_attempt_at: d.nextAttemptAt,
    last_status_code: d.lastStatusCode,
    last_error: d.lastError,
    last_attempt_at: d.lastAttemptAt,
    response_ms: d.responseMs,
    created_at: d.createdAt,
  };
}

export const eventTypeSchema = z.object({
  object: z.literal('event_type'),
  type: eventType,
  object_type: z.enum(EVENT_OBJECTS),
  summary: z.string(),
  scope: z.enum(SCOPES),
  changed: z.array(z.string()),
  consented: z.boolean().describe('The firm approved this app for this event'),
  available: z.boolean().describe('Consented, and this key holds the scope it needs: what an endpoint may ask for'),
});
