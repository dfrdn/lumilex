import type { UserRole } from '@/lib/queries/team';
import { checkOutboundUrl } from '@/lib/apps/outbound-url';
import { scopeCovers, type Scope } from '@/lib/apps/scopes';
import { EVENT_TYPES, isEventType, type EventType } from '@/lib/events/catalog';

/*
 * What an endpoint may be, and who may manage one
 * (docs/rfcs/0001-implementation-spec.md, E4). Pure: the routes, the API and
 * the page all ask these.
 *
 * An endpoint is not a new consent. Its host must be one the firm approved
 * for the app (`webhook_hosts`), and its events ones the firm approved
 * (`event_types`) whose read scope the app holds. Asking for more is a change
 * to the app's consent, made on its page, decided like an install.
 *
 * Managing endpoints is a role check, like managing keys: a partner, an
 * admin, a super_user, or a lawyer in a firm with no active partner. Switching
 * one off or deleting it is always allowed to them, whatever state the app is
 * in: narrowing is.
 */

export const MAX_EVENTS_PER_ENDPOINT = 32;
export const MAX_ENDPOINTS_PER_INSTALLATION = 10;

export interface WebhookGrant {
  status: string;
  grantedScopes: string[];
  webhookHosts: string[];
  eventTypes: string[];
}

export type EndpointCheck =
  | { ok: true; url: string; events: EventType[] }
  | { ok: false; problems: string[] };

export function checkEndpointInput(
  grant: WebhookGrant,
  input: { url: string; events: string[] },
  instanceHosts: string[],
): EndpointCheck {
  const problems: string[] = [];
  const url = checkOutboundUrl(input.url, grant.webhookHosts, { instanceHosts });
  if (!url.ok) problems.push(`url: ${url.problem}`);

  const events = [...new Set(input.events)].sort();
  if (events.length === 0) problems.push('events: at least one');
  if (events.length > MAX_EVENTS_PER_ENDPOINT) problems.push(`events: at most ${MAX_EVENTS_PER_ENDPOINT}`);
  for (const e of events) {
    if (!isEventType(e)) {
      problems.push(`events: ${e} is not an event`);
      continue;
    }
    if (!grant.eventTypes.includes(e)) problems.push(`events: ${e} was not approved for this app`);
    if (!scopeCovers(grant.grantedScopes as Scope[], EVENT_TYPES[e])) problems.push(`events: ${e} needs ${EVENT_TYPES[e]}`);
  }
  if (problems.length > 0 || !url.ok) return { ok: false, problems };
  return { ok: true, url: url.url, events: events as EventType[] };
}

export type WebhookAction = 'list' | 'create' | 'change' | 'remove';
export type WebhookRefusal = 'inactive' | 'role_cannot_manage_webhooks' | 'not_installed' | 'not_internal' | 'app_registers_its_own';

export const WEBHOOK_REFUSAL_TEXT: Record<WebhookRefusal, string> = {
  inactive: 'Your account is not active.',
  role_cannot_manage_webhooks: 'Only a partner or an admin manages webhooks.',
  not_installed: 'This app isn’t installed, so it sends nothing.',
  not_internal: 'Only your firm’s own apps are given webhooks here.',
  app_registers_its_own: 'An app from outside the firm registers its own webhooks. You can see them, switch them off or remove them here.',
};

export type WebhookDecision = { ok: true } | { ok: false; reason: WebhookRefusal; message: string };

export function decideWebhookChange(input: {
  action: WebhookAction;
  actor: { role: UserRole; active: boolean };
  firm: { activePartners: number };
  installation: { kind: string; status: string };
}): WebhookDecision {
  const refuse = (reason: WebhookRefusal): WebhookDecision => ({ ok: false, reason, message: WEBHOOK_REFUSAL_TEXT[reason] });
  if (!input.actor.active) return refuse('inactive');
  // A connected app registers its endpoints itself (/api/v1/webhook-endpoints);
  // staff see them, switch them off and remove them, but make none for it.
  const kind = input.installation.kind;
  if (kind !== 'internal' && kind !== 'connected') return refuse('not_internal');
  const role = input.actor.role;
  const may = role === 'partner' || role === 'admin' || role === 'super_user'
    || (role === 'lawyer' && input.firm.activePartners === 0);
  if (!may) return refuse('role_cannot_manage_webhooks');
  if (kind === 'connected' && input.action === 'create') return refuse('app_registers_its_own');
  if ((input.action === 'create' || input.action === 'change') && input.installation.status !== 'active') return refuse('not_installed');
  return { ok: true };
}

/** How long the old secret keeps signing after a rotation with overlap. */
export const SECRET_OVERLAP_HOURS = 24;

/** The secrets a delivery is signed with now: the current one, and the previous until its overlap ends. */
export function liveSecrets(bag: Record<string, string>, now: Date): string[] {
  const out = bag.current ? [bag.current] : [];
  if (bag.previous && bag.previousUntil && new Date(bag.previousUntil).getTime() > now.getTime()) out.push(bag.previous);
  return out;
}
