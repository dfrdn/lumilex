import { DELIVERABLE_STATUS } from '@/lib/deliverable-status';
import { MATTER_STATUS } from '@/lib/matter-status';
import { TASK_STATUS } from '@/lib/task-status';
import { encodeCursor } from './paging';
import type { ClientDto } from './dto/clients';
import type { MatterDto } from './dto/matters';
import type { SubjectDto } from './dto/subjects';
import type { DeliverableDto } from './dto/deliverables';
import type { TaskDto } from './dto/tasks';
import type { CalendarItemDto } from './dto/calendar';
import type { FileDto } from './dto/files';
import type { TimeEntryDto } from './dto/time';
import type { InvoiceDto } from './dto/invoices';
import type { PersonDto } from './dto/people';
import type { ProposalDto } from './dto/proposals';
import type { WebhookDeliveryDto, WebhookEndpointDto } from './dto/webhooks';
import type { EventEnvelope } from '@/lib/events/catalog';

/*
 * The examples the OpenAPI document shows (lib/api/v1/openapi.ts). Pure and
 * invented: no firm, client or person in them is real, the addresses are on
 * the reserved `.example` TLD, and examples.test.ts parses every one against
 * its endpoint's own schema, so an example cannot drift from the shape.
 */

const PERSON_A = 'person-3f1c9a52-7d4e-4b8a-9c21-5e6f7a8b9c01';
const PERSON_B = 'person-8a2b4c6d-1e3f-4a5b-8c7d-9e0f1a2b3c4d';
const CLIENT = 'client-6b7c8d9e-0f1a-4b2c-8d3e-4f5a6b7c8d9e';
const MATTER = 'matter-1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d';
const FIRM_PREFIX = '9d8c7b6a-5f4e-4d3c-8b2a-1f0e9d8c7b6a';
const STAMP = '2026-12-01T02:15:00.000Z';

export const clientExample: ClientDto = {
  object: 'client', id: CLIENT, name: 'Example Trading Corp.', code: 1042, status: 'Active',
  contact_email: 'accounts@trading.example', phone_number: '+63 2 8000 0000', created_at: STAMP, updated_at: STAMP,
};

export const matterExample: MatterDto = {
  object: 'matter', id: MATTER, name: 'Lease review, warehouse', code: '1042-003', client_id: CLIENT,
  client_name: clientExample.name, type: 'Advisory', status: MATTER_STATUS.ONGOING, team_person_ids: [PERSON_A, PERSON_B],
  is_case: false, case_title: null, case_number: null, court: null, parent_matter_id: null,
  opened_on: '2026-11-03', created_at: STAMP, updated_at: STAMP,
};

export const subjectExample: SubjectDto = {
  object: 'subject', id: 'subject-2c3d4e5f-6a7b-4c8d-9e0f-1a2b3c4d5e6f', type: 'corporation', name: 'Example Trading Corp.',
  status: 'Active', client_id: CLIENT, client_name: clientExample.name, team_person_ids: [PERSON_A], phase: 'Post-incorporation',
  health: 'on_track', overdue: 0, due_soon: 1, waiting_on_client: false,
  next: { label: 'General Information Sheet', due: '2026-12-30' }, updated_at: STAMP,
};

export const deliverableExample: DeliverableDto = {
  object: 'deliverable', id: 'deliverable-4e5f6a7b-8c9d-4e0f-8a1b-2c3d4e5f6a7b', name: 'Lease review memo', matter_id: MATTER,
  matter_name: matterExample.name, type: 'Client', subtype: 'Memo', status: DELIVERABLE_STATUS.DRAFTING,
  is_finalized: false, is_closed: false, is_handed_off: false, priority: 'Normal', due_date: '2026-12-10', done_on: null,
  drafter_ids: [PERSON_B], reviewer_ids: [PERSON_A], currently_with_ids: [PERSON_B], subject_id: null,
  created_at: STAMP, updated_at: STAMP,
};

export const taskExample: TaskDto = {
  object: 'task', id: 'task-5f6a7b8c-9d0e-4f1a-8b2c-3d4e5f6a7b8c', name: 'Ask the client for the signed lease', matter_id: MATTER,
  matter_name: matterExample.name, status: TASK_STATUS.NOT_STARTED, done: false, priority: null, due_date: '2026-12-05',
  assignee_ids: [PERSON_B], subject_id: null, created_at: STAMP, updated_at: STAMP,
};

export const taskCreateExample = {
  name: taskExample.name, matter_id: MATTER, due_date: '2026-12-05', assignee_ids: [PERSON_B],
};

export const taskUpdateExample = { status: TASK_STATUS.DONE };

export const calendarItemExample: CalendarItemDto = {
  object: 'calendar_item', kind: 'meeting', id: 'meeting-6a7b8c9d-0e1f-4a2b-8c3d-4e5f6a7b8c9d', title: 'Lease walkthrough',
  matter_id: MATTER, matter_name: matterExample.name, starts_at: '2026-12-04T02:00:00.000Z', ends_at: '2026-12-04T03:00:00.000Z',
  all_day: false, type: 'Client meeting', status: null,
};

export const fileExample: FileDto = {
  object: 'file', id: 'file-7b8c9d0e-1f2a-4b3c-8d4e-5f6a7b8c9d0e', name: 'Signed lease', matter_id: MATTER,
  matter_name: matterExample.name, origin: 'Client', deliverable_id: null, received_on: '2026-12-02', sent_or_filed_on: null,
  document_date: '2026-11-28', attachments: [{ index: 0, name: 'lease-signed.pdf', downloadable: true }],
  created_at: STAMP, updated_at: STAMP,
};

const INSTALLATION = '1b2c3d4e-5f6a-4b7c-8d8e-9f0a1b2c3d4e';
const UPLOAD = '8c9d0e1f-2a3b-4c4d-8e5f-6a7b8c9d0e1f';
const STORAGE_PATH = `${FIRM_PREFIX}/api-uploads/${INSTALLATION}/${UPLOAD}/lease-signed.pdf`;

export const uploadCreateExample = { matter_id: MATTER, name: 'lease-signed.pdf', size: 482113, content_type: 'application/pdf' };

export const uploadExample = {
  object: 'upload' as const, id: UPLOAD,
  upload_url: 'https://storage.firm.example/upload/sign/files/…', storage_path: STORAGE_PATH, expires_in: 7200,
};

export const uploadCompleteExample = { matter_id: MATTER, name: 'Signed lease', storage_path: STORAGE_PATH };

export const timeEntryExample: TimeEntryDto = {
  object: 'time_entry', id: 'dtr-9d0e1f2a-3b4c-4d5e-8f6a-7b8c9d0e1f2a', date: '2026-12-02', minutes: 90,
  description: 'Reviewed the lease and marked up the renewal clause', person_id: PERSON_B, with_person_ids: [],
  matter_id: MATTER, client_name: clientExample.name, billable: true, billed: false, created_at: STAMP, updated_at: STAMP,
};

export const invoiceExample: InvoiceDto = {
  object: 'invoice', id: 3107, number: 'PREFIX-2026-12-001', kind: 'Hourly', client_id: CLIENT, client_name: clientExample.name,
  matter_id: MATTER, matter_name: matterExample.name, billing_month: '2026-11', status: 'Sent', currency: 'PHP',
  total_hours: 12.5, total_amount: 87500, total_expenses: 1200, sent_on: '2026-12-01', due_on: '2026-12-31',
  paid_on: null, paid_amount: 0,
  payments: [],
  created_at: STAMP, updated_at: STAMP,
};

export const personExample: PersonDto = {
  object: 'person', id: PERSON_A, name: 'Alex Example', email: 'alex@firm.example', role: 'partner', position: 'Partner', active: true,
};

export const proposalCreateExample = {
  kind: 'task' as const,
  agent: 'docket-watcher',
  matter_id: MATTER,
  payload: { name: 'File the reply to the comment', due_date: '2026-12-15', assignee_ids: [PERSON_B] },
  reasoning: 'The court’s order of 1 December gives ten days to reply to the comment.',
  confidence: 0.86,
  evidence: [{ label: 'Order dated 1 December 2026', url: 'https://docket.example/orders/4821' }],
  dedupe_key: 'order-4821-reply',
};

export const proposalExample: ProposalDto = {
  object: 'proposal', id: '1842', kind: 'task', status: 'pending', is_expired: false, agent: 'docket-watcher',
  matter_id: MATTER, payload: proposalCreateExample.payload, dedupe_key: 'order-4821-reply', expires_at: null,
  created_at: STAMP, updated_at: STAMP, decided_at: null, dismiss_reason: null, created: null,
};

/** A list page of one example row, with the cursor a real page would carry. */
export function pageExample<T extends { id: string | number }>(row: T): { data: T[]; next_cursor: string } {
  return { data: [row], next_cursor: encodeCursor(row.id) };
}

export const metaExample = {
  object: 'meta' as const, api_version: 1 as const, instance_version: '3f9c2e7a1b04',
  firm: { id: FIRM_PREFIX, name: 'Example Law Offices' },
};

export const meExample = {
  object: 'me' as const,
  app: { id: 'internal.0a1b2c3d-4e5f-4a6b-8c7d-8e9f0a1b2c3d', name: 'Matter dashboard sync' },
  installation: { id: INSTALLATION, status: 'active' },
  key: { id: '2c3d4e5f-6a7b-4c8d-9e9f-0a1b2c3d4e5f', prefix: 'lmx_key_4k2QmT8b', expires_at: '2027-03-01T02:15:00.000Z' },
  scopes: ['matters:read' as const, 'tasks:read' as const, 'tasks:write' as const],
  principal: { id: 'svc-3d4e5f6a-7b8c-4d9e-8f0a-1b2c3d4e5f6a', kind: 'service' as const, role: 'admin' },
};

const ENDPOINT = '4e5f6a7b-8c9d-4e0f-8a1b-2c3d4e5f6a7b';
const DELIVERY = '5f6a7b8c-9d0e-4f1a-8b2c-3d4e5f6a7b8c';

export const webhookEndpointExample: WebhookEndpointDto = {
  object: 'webhook_endpoint', id: ENDPOINT, url: 'https://hooks.firm.example/lumilex', events: ['deliverable.filed', 'task.completed'],
  description: 'Docketing sync', active: true, disabled_reason: null, consecutive_failures: 0, last_success_at: STAMP, created_at: STAMP,
};

export const webhookEndpointCreateExample = {
  url: webhookEndpointExample.url, events: webhookEndpointExample.events, description: webhookEndpointExample.description,
};

export const webhookEndpointCreatedExample = { ...webhookEndpointExample, last_success_at: null, secret: 'whsec_…' };

export const webhookSecretExample = {
  object: 'webhook_secret' as const, endpoint_id: ENDPOINT, secret: 'whsec_…', previous_valid_until: '2026-12-02T02:15:00.000Z',
};

export const webhookDeliveryExample: WebhookDeliveryDto = {
  object: 'webhook_delivery', id: DELIVERY, endpoint_id: ENDPOINT, event_id: 'evt_6a7b8c9d-0e1f-4a2b-8c3d-4e5f6a7b8c9d',
  event_type: 'deliverable.filed', status: 'succeeded', attempt: 1, next_attempt_at: STAMP, last_status_code: 200, last_error: null,
  last_attempt_at: STAMP, response_ms: 142, created_at: STAMP,
};

export const eventExample: EventEnvelope = {
  id: 'evt_6a7b8c9d-0e1f-4a2b-8c3d-4e5f6a7b8c9d', type: 'deliverable.filed', version: 1, occurred_at: STAMP,
  installation: { id: INSTALLATION }, actor: { type: 'human' },
  data: {
    object: 'deliverable', id: 'deliverable-0e1f2a3b-4c5d-4e6f-8a7b-8c9d0e1f2a3b', matter_id: MATTER,
    changed: { status: { from: DELIVERABLE_STATUS.PRE_FINALIZED, to: DELIVERABLE_STATUS.FILED_OR_SENT_OUT } },
  },
};

export const eventTypeExample = {
  object: 'event_type' as const, type: 'deliverable.filed' as const, object_type: 'deliverable' as const,
  summary: 'A deliverable was filed, sent out or acknowledged', scope: 'deliverables:read' as const, changed: ['status'],
  consented: true, available: true,
};
