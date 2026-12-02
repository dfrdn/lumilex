import { z } from 'zod';
import { defineEndpoint } from './endpoint';
import type { ProblemCode } from './problem';
import { clientSchema } from './dto/clients';
import { matterSchema } from './dto/matters';
import { SUBJECT_TYPE_NAMES, subjectSchema, type SubjectType } from './dto/subjects';
import { deliverableSchema } from './dto/deliverables';
import { taskCreateSchema, taskSchema, taskUpdateSchema } from './dto/tasks';
import { calendarItemSchema } from './dto/calendar';
import { fileSchema, uploadCompleteSchema, uploadCreateSchema, uploadSchema } from './dto/files';
import { timeEntrySchema } from './dto/time';
import { invoiceSchema } from './dto/invoices';
import { personSchema } from './dto/people';
import { PROPOSAL_STATUSES, proposalCreateSchema, proposalSchema } from './dto/proposals';
import {
  endpointCreateSchema, endpointUpdateSchema, eventTypeSchema, rotateSchema, webhookDeliverySchema,
  webhookEndpointSchema, webhookEndpointWithSecretSchema, webhookSecretSchema,
} from './dto/webhooks';
import { eventEnvelopeSchema } from '@/lib/events/catalog';
import { SCOPES } from '@/lib/apps/scopes';
import * as ex from './examples';

/*
 * Every /api/v1 endpoint (docs/rfcs/0001-implementation-spec.md, D3). Pure.
 * scripts/generate-openapi.ts writes public/api/v1/openapi.json from this
 * list, `--check` fails when the file is stale, and spec.snapshot.json holds
 * what has been published: a path, field or enum value removed from it is a
 * breaking change, and breaking changes go in a v2.
 */

const SINCE = '2026-12-01';

const AUTH: readonly ProblemCode[] = [
  'token_malformed', 'token_invalid', 'token_expired', 'token_revoked', 'app_suspended', 'app_not_installed',
  'misdirected_host', 'rate_limited',
];
const READ: readonly ProblemCode[] = [...AUTH, 'scope_missing', 'scope_not_granted', 'record_out_of_scope'];
const LIST: readonly ProblemCode[] = [...READ, 'validation_failed'];
const ONE: readonly ProblemCode[] = [...READ, 'not_found'];
const WRITE: readonly ProblemCode[] = [...READ, 'validation_failed', 'not_found', 'idempotency_conflict', 'idempotency_in_progress'];

const HOOKS_SINCE = '2026-12-02';
const HOOK_WRITE: readonly ProblemCode[] = [...WRITE, 'webhook_not_allowed'];

const AGENTS_SINCE = '2026-12-06';

const page = <T extends z.ZodType>(item: T) => z.object({ data: z.array(item), next_cursor: z.string().nullable() });

const date = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/, 'YYYY-MM-DD');

export const endpoints = {
  meta: defineEndpoint({
    id: 'getMeta', method: 'GET', path: '/meta', scope: 'authenticated', tag: 'About',
    summary: 'The API version and the firm this key belongs to',
    response: z.object({
      object: z.literal('meta'),
      api_version: z.literal(1),
      instance_version: z.string(),
      firm: z.object({ id: z.string(), name: z.string() }),
    }),
    errors: AUTH, example: { response: ex.metaExample }, recordScope: 'any', since: SINCE,
  }),
  me: defineEndpoint({
    id: 'getMe', method: 'GET', path: '/me', scope: 'authenticated', tag: 'About',
    summary: 'Which app is calling, what it may do, and who it acts as',
    response: z.object({
      object: z.literal('me'),
      app: z.object({ id: z.string(), name: z.string() }),
      installation: z.object({ id: z.string(), status: z.string() }),
      key: z.object({ id: z.string(), prefix: z.string(), expires_at: z.string() }),
      scopes: z.array(z.enum(SCOPES)).describe('The scopes this key may use now: its own, within what the firm grants'),
      principal: z.object({ id: z.string(), kind: z.enum(['service', 'delegate']), role: z.string().nullable() }),
    }),
    errors: AUTH, example: { response: ex.meExample }, recordScope: 'any', since: SINCE,
  }),

  listClients: defineEndpoint({
    id: 'listClients', method: 'GET', path: '/clients', scope: 'clients:read', tag: 'Clients',
    summary: 'Clients', paged: true, response: page(clientSchema), errors: LIST, example: { response: ex.pageExample(ex.clientExample) }, since: SINCE,
  }),
  getClient: defineEndpoint({
    id: 'getClient', method: 'GET', path: '/clients/{id}', scope: 'clients:read', tag: 'Clients',
    summary: 'One client', response: clientSchema, errors: ONE, example: { response: ex.clientExample }, recordScope: { client: { param: 'id' } }, since: SINCE,
  }),

  listMatters: defineEndpoint({
    id: 'listMatters', method: 'GET', path: '/matters', scope: 'matters:read', tag: 'Matters',
    summary: 'Matters the app’s access reaches', paged: true,
    query: z.object({ client_id: z.string().max(200).optional(), status: z.string().max(40).optional() }),
    response: page(matterSchema), errors: LIST, example: { response: ex.pageExample(ex.matterExample) }, recordScope: { client: { query: 'client_id' } }, since: SINCE,
  }),
  getMatter: defineEndpoint({
    id: 'getMatter', method: 'GET', path: '/matters/{id}', scope: 'matters:read', tag: 'Matters',
    summary: 'One matter', response: matterSchema, errors: ONE, example: { response: ex.matterExample }, recordScope: { matter: { param: 'id' }, client: { lookup: { table: 'matters', key: 'notion_id', column: 'client_id' } } }, since: SINCE,
  }),

  listSubjects: defineEndpoint({
    id: 'listSubjects', method: 'GET', path: '/subjects', scope: 'subjects:read', tag: 'Subjects',
    summary: 'Companies, marks and cases, with their stored status',
    description: 'Only the types whose practice area the firm has installed. Asking for a type whose area is removed answers 404 app_not_installed.',
    paged: true,
    query: z.object({ type: z.enum(SUBJECT_TYPE_NAMES as [SubjectType, ...SubjectType[]]).optional() }),
    response: page(subjectSchema), errors: [...LIST, 'app_not_installed'], example: { response: ex.pageExample(ex.subjectExample) }, since: SINCE,
  }),
  getSubject: defineEndpoint({
    id: 'getSubject', method: 'GET', path: '/subjects/{id}', scope: 'subjects:read', tag: 'Subjects',
    summary: 'One company, mark or case',
    description: 'A company, mark or case whose practice area is removed answers 404 app_not_installed.',
    response: subjectSchema, errors: [...ONE, 'app_not_installed'], example: { response: ex.subjectExample }, recordScope: { subject: { param: 'id' } }, since: SINCE,
  }),

  listDeliverables: defineEndpoint({
    id: 'listDeliverables', method: 'GET', path: '/deliverables', scope: 'deliverables:read', tag: 'Deliverables',
    summary: 'Deliverables on the matters the app’s access reaches', paged: true,
    query: z.object({ matter_id: z.string().max(200).optional(), open: z.enum(['true', 'false']).optional() }),
    response: page(deliverableSchema), errors: LIST, example: { response: ex.pageExample(ex.deliverableExample) }, recordScope: { matter: { query: 'matter_id' } }, since: SINCE,
  }),
  getDeliverable: defineEndpoint({
    id: 'getDeliverable', method: 'GET', path: '/deliverables/{id}', scope: 'deliverables:read', tag: 'Deliverables',
    summary: 'One deliverable', response: deliverableSchema, errors: ONE, example: { response: ex.deliverableExample }, recordScope: { matter: { lookup: { table: 'deliverables', key: 'notion_id', column: 'matter_id' } }, deliverable: { param: 'id' } }, since: SINCE,
  }),

  listTasks: defineEndpoint({
    id: 'listTasks', method: 'GET', path: '/tasks', scope: 'tasks:read', tag: 'Tasks',
    summary: 'Tasks on the matters the app’s access reaches', paged: true,
    query: z.object({ matter_id: z.string().max(200).optional() }),
    response: page(taskSchema), errors: LIST, example: { response: ex.pageExample(ex.taskExample) }, recordScope: { matter: { query: 'matter_id' } }, since: SINCE,
  }),
  getTask: defineEndpoint({
    id: 'getTask', method: 'GET', path: '/tasks/{id}', scope: 'tasks:read', tag: 'Tasks',
    summary: 'One task', response: taskSchema, errors: ONE, example: { response: ex.taskExample }, recordScope: { matter: { lookup: { table: 'tasks', key: 'notion_id', column: 'matter_id' } } }, since: SINCE,
  }),
  createTask: defineEndpoint({
    id: 'createTask', method: 'POST', path: '/tasks', scope: 'tasks:write', tag: 'Tasks',
    summary: 'Create a task on a matter', body: taskCreateSchema, response: taskSchema, status: 201,
    errors: WRITE, example: { request: ex.taskCreateExample, response: ex.taskExample }, since: SINCE,
  }),
  updateTask: defineEndpoint({
    id: 'updateTask', method: 'PATCH', path: '/tasks/{id}', scope: 'tasks:write', tag: 'Tasks',
    summary: 'Change a task', body: taskUpdateSchema, response: taskSchema, errors: WRITE, example: { request: ex.taskUpdateExample, response: { ...ex.taskExample, status: ex.taskUpdateExample.status, done: true } }, since: SINCE,
  }),

  listCalendarItems: defineEndpoint({
    id: 'listCalendarItems', method: 'GET', path: '/calendar-items', scope: 'calendar:read', tag: 'Calendar',
    summary: 'Hearings, meetings and deadlines between two days (Manila), at most 31 days apart',
    query: z.object({ from: date, to: date }),
    response: z.object({ data: z.array(calendarItemSchema), next_cursor: z.null() }),
    errors: LIST, example: { response: { data: [ex.calendarItemExample], next_cursor: null } }, since: SINCE,
  }),

  listFiles: defineEndpoint({
    id: 'listFiles', method: 'GET', path: '/files', scope: 'files:read', tag: 'Files',
    summary: 'File details: names, dates and which matter. Never the documents', paged: true,
    query: z.object({ matter_id: z.string().max(200).optional() }),
    response: page(fileSchema), errors: LIST, example: { response: ex.pageExample(ex.fileExample) }, recordScope: { matter: { query: 'matter_id' } }, since: SINCE,
  }),
  getFile: defineEndpoint({
    id: 'getFile', method: 'GET', path: '/files/{id}', scope: 'files:read', tag: 'Files',
    summary: 'One file’s details', response: fileSchema, errors: ONE, example: { response: ex.fileExample }, recordScope: { matter: { lookup: { table: 'files', key: 'notion_id', column: 'matter_id' } } }, since: SINCE,
  }),
  getFileContent: defineEndpoint({
    id: 'getFileContent', method: 'GET', path: '/files/{id}/content', scope: 'files:content', tag: 'Files',
    summary: 'Download one of a file’s documents',
    description: 'Answers 302 to a link that works for 60 seconds. Every download is recorded in the firm’s audit log.',
    query: z.object({ attachment: z.string().regex(/^\d{1,3}$/).optional() }),
    response: z.null(), status: 302, content: true, errors: [...ONE, 'validation_failed'], recordScope: { matter: { lookup: { table: 'files', key: 'notion_id', column: 'matter_id' } } }, since: SINCE,
  }),
  createUpload: defineEndpoint({
    id: 'createUpload', method: 'POST', path: '/files/uploads', scope: 'files:write', tag: 'Files',
    summary: 'Start an upload to a matter: returns a URL to PUT the document to',
    body: uploadCreateSchema, response: uploadSchema, status: 201, errors: WRITE, example: { request: ex.uploadCreateExample, response: ex.uploadExample }, since: SINCE,
  }),
  completeUpload: defineEndpoint({
    id: 'completeUpload', method: 'POST', path: '/files/uploads/{id}/complete', scope: 'files:write', tag: 'Files',
    summary: 'Finish an upload: the document becomes a file on the matter',
    body: uploadCompleteSchema, response: fileSchema, status: 201, errors: WRITE, example: { request: ex.uploadCompleteExample, response: ex.fileExample }, since: SINCE,
  }),

  listTimeEntries: defineEndpoint({
    id: 'listTimeEntries', method: 'GET', path: '/time-entries', scope: 'time:read', tag: 'Time',
    summary: 'Time records the app’s access reaches', paged: true,
    query: z.object({ from: date.optional(), to: date.optional(), matter_id: z.string().max(200).optional() }),
    response: page(timeEntrySchema), errors: LIST, example: { response: ex.pageExample(ex.timeEntryExample) }, recordScope: { matter: { query: 'matter_id' } }, since: SINCE,
  }),

  listInvoices: defineEndpoint({
    id: 'listInvoices', method: 'GET', path: '/invoices', scope: 'invoices:read', tag: 'Invoices',
    summary: 'Invoices', paged: true,
    query: z.object({ client_id: z.string().max(200).optional(), status: z.string().max(40).optional() }),
    response: page(invoiceSchema), errors: LIST, example: { response: ex.pageExample({ ...ex.invoiceExample, payments: undefined }) }, recordScope: { client: { query: 'client_id' } }, since: SINCE,
  }),
  getInvoice: defineEndpoint({
    id: 'getInvoice', method: 'GET', path: '/invoices/{id}', scope: 'invoices:read', tag: 'Invoices',
    summary: 'One invoice, with its payments', response: invoiceSchema, errors: ONE, example: { response: ex.invoiceExample }, recordScope: { client: { lookup: { table: 'invoices', key: 'id', column: 'client_id' } } }, since: SINCE,
  }),

  listPeople: defineEndpoint({
    id: 'listPeople', method: 'GET', path: '/people', scope: 'people:read', tag: 'People',
    summary: 'The firm’s staff: names, roles and emails', paged: 'no_updated_since',
    query: z.object({ active: z.enum(['true', 'false']).optional() }),
    response: page(personSchema), errors: LIST, example: { response: ex.pageExample(ex.personExample) }, since: SINCE,
  }),

  listEventTypes: defineEndpoint({
    id: 'listEventTypes', method: 'GET', path: '/event-types', scope: 'authenticated', tag: 'Events',
    summary: 'Every event, the scope it needs, and whether this app may receive it',
    response: z.object({ data: z.array(eventTypeSchema), next_cursor: z.null() }),
    errors: AUTH, example: { response: { data: [ex.eventTypeExample], next_cursor: null } }, recordScope: 'any', since: HOOKS_SINCE,
  }),
  listEvents: defineEndpoint({
    id: 'listEvents', method: 'GET', path: '/events', scope: 'authenticated', tag: 'Events',
    summary: 'The pull feed: the events this app was approved for and holds the scope of, oldest first',
    description: 'The same events webhooks carry, kept 30 days and never older than the app’s installation. '
      + 'Only events about records the app can read are listed, so a page may hold fewer than `limit`; walk `next_cursor` until it is null.',
    paged: 'no_updated_since',
    query: z.object({ type: z.string().max(64).optional() }),
    response: page(eventEnvelopeSchema), errors: LIST,
    example: { response: { data: [ex.eventExample], next_cursor: null } }, since: HOOKS_SINCE,
  }),

  listWebhookEndpoints: defineEndpoint({
    id: 'listWebhookEndpoints', method: 'GET', path: '/webhook-endpoints', scope: 'webhooks:manage', tag: 'Webhooks',
    summary: 'This app’s webhook endpoints', response: z.object({ data: z.array(webhookEndpointSchema), next_cursor: z.null() }),
    errors: READ, example: { response: { data: [ex.webhookEndpointExample], next_cursor: null } }, since: HOOKS_SINCE,
  }),
  createWebhookEndpoint: defineEndpoint({
    id: 'createWebhookEndpoint', method: 'POST', path: '/webhook-endpoints', scope: 'webhooks:manage', tag: 'Webhooks',
    summary: 'Add an endpoint: returns its signing secret, once',
    description: 'The URL must be https, on a host the firm approved for this app, and the events ones it approved and whose read scope the app holds. '
      + 'Anything else answers 422 webhook_not_allowed, naming what is missing.',
    body: endpointCreateSchema, response: webhookEndpointWithSecretSchema, status: 201, errors: HOOK_WRITE,
    example: { request: ex.webhookEndpointCreateExample, response: ex.webhookEndpointCreatedExample }, since: HOOKS_SINCE,
  }),
  updateWebhookEndpoint: defineEndpoint({
    id: 'updateWebhookEndpoint', method: 'PATCH', path: '/webhook-endpoints/{id}', scope: 'webhooks:manage', tag: 'Webhooks',
    summary: 'Change an endpoint, or switch it off or back on',
    body: endpointUpdateSchema, response: webhookEndpointSchema, errors: HOOK_WRITE,
    example: { request: { active: true }, response: ex.webhookEndpointExample }, since: HOOKS_SINCE,
  }),
  deleteWebhookEndpoint: defineEndpoint({
    id: 'deleteWebhookEndpoint', method: 'DELETE', path: '/webhook-endpoints/{id}', scope: 'webhooks:manage', tag: 'Webhooks',
    summary: 'Remove an endpoint and its delivery log',
    response: z.object({ object: z.literal('webhook_endpoint'), id: z.string(), deleted: z.literal(true) }),
    errors: [...READ, 'not_found'], example: { response: { object: 'webhook_endpoint', id: ex.webhookEndpointExample.id, deleted: true } },
    since: HOOKS_SINCE,
  }),
  rotateWebhookSecret: defineEndpoint({
    id: 'rotateWebhookSecret', method: 'POST', path: '/webhook-endpoints/{id}/rotate', scope: 'webhooks:manage', tag: 'Webhooks',
    summary: 'A new signing secret; the old one keeps signing for 24 hours unless `overlap` is false',
    body: rotateSchema, response: webhookSecretSchema, errors: WRITE,
    example: { request: { overlap: true }, response: ex.webhookSecretExample }, since: HOOKS_SINCE,
  }),
  testWebhookEndpoint: defineEndpoint({
    id: 'testWebhookEndpoint', method: 'POST', path: '/webhook-endpoints/{id}/test', scope: 'webhooks:manage', tag: 'Webhooks',
    summary: 'Send a `ping` to the endpoint now, and say how it went',
    body: z.object({}), response: webhookDeliverySchema, errors: HOOK_WRITE,
    example: { request: {}, response: { ...ex.webhookDeliveryExample, event_type: 'ping' } }, since: HOOKS_SINCE,
  }),
  listWebhookDeliveries: defineEndpoint({
    id: 'listWebhookDeliveries', method: 'GET', path: '/webhook-endpoints/{id}/deliveries', scope: 'webhooks:manage', tag: 'Webhooks',
    summary: 'An endpoint’s deliveries, newest first', paged: 'no_updated_since',
    response: page(webhookDeliverySchema), errors: [...LIST, 'not_found'],
    example: { response: { data: [ex.webhookDeliveryExample], next_cursor: null } }, since: HOOKS_SINCE,
  }),
  redeliverWebhook: defineEndpoint({
    id: 'redeliverWebhook', method: 'POST', path: '/webhook-deliveries/{id}/redeliver', scope: 'webhooks:manage', tag: 'Webhooks',
    summary: 'Queue a delivery again from its first attempt, with the same webhook-id',
    body: z.object({}), response: webhookDeliverySchema, errors: WRITE,
    example: { request: {}, response: { ...ex.webhookDeliveryExample, status: 'pending', attempt: 0 } }, since: HOOKS_SINCE,
  }),

  fileProposal: defineEndpoint({
    id: 'fileProposal', method: 'POST', path: '/proposals', scope: 'proposals:write', tag: 'Suggestions',
    summary: 'File a suggestion from one of the app’s agents, for a person to accept or dismiss',
    description: 'The agent must be one the app’s manifest declares, and the firm must let it suggest (403 `agent_not_permitted`). '
      + 'The matter must be one the app’s account can read, or it is `not_found`. Nothing is created until a person accepts it, '
      + 'and accepting acts as that person. At most 200 a day per installation unless the firm has another ceiling (`rate_limited`). The same `dedupe_key` again '
      + 'returns the first suggestion with `deduplicated: true` and status 200.',
    body: proposalCreateSchema, response: proposalSchema, status: 201,
    errors: [...WRITE, 'agent_not_permitted'],
    example: { request: ex.proposalCreateExample, response: ex.proposalExample }, since: AGENTS_SINCE,
  }),
  listProposals: defineEndpoint({
    id: 'listProposals', method: 'GET', path: '/proposals', scope: 'proposals:write', tag: 'Suggestions',
    summary: 'The suggestions this app’s agents filed, in the order they were filed, with what became of each', paged: true,
    query: z.object({ status: z.enum(PROPOSAL_STATUSES).optional() }),
    response: page(proposalSchema), errors: LIST,
    example: { response: ex.pageExample(ex.proposalExample) }, since: AGENTS_SINCE,
  }),
} as const;

export type EndpointKey = keyof typeof endpoints;
