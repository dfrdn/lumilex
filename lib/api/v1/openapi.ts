import { z } from 'zod';
import { SCOPES, SCOPE_TEXT } from '@/lib/apps/scopes';
import { endpoints } from './endpoints';
import type { EndpointDefinition } from './endpoint';
import { DEFAULT_LIMIT, MAX_LIMIT } from './paging';
import { PROBLEMS, problemSchema } from './problem';

/*
 * The OpenAPI 3.1 document, built from the endpoint registry with zod's own
 * JSON Schema output (no generator dependency). Pure: scripts/generate-openapi.ts
 * writes it to public/api/v1/openapi.json, and `--check` fails when that file
 * no longer matches. `surface()` is what spec.snapshot.json records.
 */

type Json = Record<string, unknown>;

function schemaOf(schema: z.ZodType, io: 'input' | 'output'): Json {
  const out = z.toJSONSchema(schema, { target: 'draft-2020-12', io, unrepresentable: 'any' }) as Json;
  delete out.$schema;
  return out;
}

function queryParameters(def: EndpointDefinition): Json[] {
  const params: Json[] = [];
  if (def.paged) {
    params.push(
      { name: 'limit', in: 'query', required: false, schema: { type: 'integer', minimum: 1, maximum: MAX_LIMIT, default: DEFAULT_LIMIT } },
      { name: 'cursor', in: 'query', required: false, schema: { type: 'string' }, description: 'The `next_cursor` of the page before.' },
    );
    if (def.paged !== 'no_updated_since') {
      params.push({
        name: 'updated_since', in: 'query', required: false, schema: { type: 'string', format: 'date-time' },
        description: 'Only records changed at or after this time.',
      });
    }
  }
  if (def.query instanceof z.ZodObject) {
    const shape = def.query.shape as Record<string, z.ZodType>;
    for (const [name, field] of Object.entries(shape)) {
      params.push({ name, in: 'query', required: !field.safeParse(undefined).success, schema: schemaOf(field, 'input') });
    }
  }
  return params;
}

function pathParameters(path: string): Json[] {
  return [...path.matchAll(/\{(\w+)\}/g)].map((m) => ({ name: m[1], in: 'path', required: true, schema: { type: 'string' } }));
}

export function buildOpenApi(): Json {
  const paths: Record<string, Record<string, Json>> = {};
  for (const def of Object.values(endpoints) as EndpointDefinition[]) {
    const status = String(def.status ?? 200);
    const responses: Json = {};
    if (def.status === 302) {
      responses[status] = { description: 'A link to the document, valid for 60 seconds', headers: { Location: { schema: { type: 'string' } } } };
    } else {
      responses[status] = {
        description: 'OK',
        content: {
          'application/json': {
            schema: schemaOf(def.response, 'output'),
            ...(def.example?.response !== undefined ? { example: def.example.response } : {}),
          },
        },
      };
    }
    for (const code of [...new Set(def.errors)].sort()) {
      const httpStatus = String(PROBLEMS[code].status);
      const existing = responses[httpStatus] as Json | undefined;
      const codes = [...((existing?.['x-lumilex-codes'] as string[] | undefined) ?? []), code].sort();
      responses[httpStatus] = {
        description: codes.map((c) => PROBLEMS[c as keyof typeof PROBLEMS].title).join('; '),
        'x-lumilex-codes': codes,
        content: { 'application/problem+json': { schema: { $ref: '#/components/schemas/Problem' } } },
      };
    }
    const op: Json = {
      operationId: def.id,
      summary: def.summary,
      ...(def.description ? { description: def.description } : {}),
      tags: [def.tag],
      security: [{ apiKey: [] }],
      'x-lumilex-scope': def.scope,
      'x-lumilex-since': def.since,
      parameters: [...pathParameters(def.path), ...queryParameters(def)],
      ...(def.body
        ? {
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: schemaOf(def.body, 'input'),
                ...(def.example?.request !== undefined ? { example: def.example.request } : {}),
              },
            },
          },
        }
        : {}),
      ...(def.method !== 'GET'
        ? { 'x-lumilex-idempotency': 'Send an Idempotency-Key header to make a retry safe.' }
        : {}),
      responses,
    };
    const key = `/api/v1${def.path}`;
    paths[key] = { ...(paths[key] ?? {}), [def.method.toLowerCase()]: op };
  }

  return {
    openapi: '3.1.0',
    info: {
      title: 'Lumilex API',
      version: '1',
      description:
        'A firm’s own software reads and updates its records as an internal app, with a key a partner approved. '
        + 'Every call runs as the app’s service account, under the same access rules as a person, narrowed by the app’s scopes.',
    },
    servers: [{ url: '/' }],
    'x-lumilex-scopes': Object.fromEntries(SCOPES.map((s) => [s, SCOPE_TEXT[s]])),
    components: {
      securitySchemes: {
        apiKey: { type: 'http', scheme: 'bearer', bearerFormat: 'lmx_key_…', description: 'An API key, sent as `Authorization: Bearer lmx_key_…`.' },
      },
      schemas: { Problem: schemaOf(problemSchema, 'output') },
    },
    paths: Object.fromEntries(Object.entries(paths).sort(([a], [b]) => a.localeCompare(b))),
  };
}

/**
 * What a client can rely on: every operation, the fields of its response and
 * request, and every enum value. A later document must contain all of this;
 * spec.snapshot.test.ts holds it so.
 */
export function surface(doc: Json): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  const walk = (node: unknown, at: string, into: Set<string>) => {
    if (!node || typeof node !== 'object') return;
    const n = node as Json;
    if (Array.isArray(n.enum)) for (const v of n.enum) into.add(`${at}=${String(v)}`);
    if (n.const !== undefined) into.add(`${at}=${String(n.const)}`);
    if (n.properties && typeof n.properties === 'object') {
      for (const [k, v] of Object.entries(n.properties as Json)) {
        into.add(`${at}.${k}`);
        walk(v, `${at}.${k}`, into);
      }
    }
    if (n.items) walk(n.items, `${at}[]`, into);
    for (const k of ['anyOf', 'oneOf', 'allOf'] as const) {
      if (Array.isArray(n[k])) for (const v of n[k] as unknown[]) walk(v, at, into);
    }
  };
  for (const [path, ops] of Object.entries(doc.paths as Record<string, Record<string, Json>>)) {
    for (const [method, op] of Object.entries(ops)) {
      const into = new Set<string>([`scope=${op['x-lumilex-scope']}`]);
      for (const p of (op.parameters as Json[]) ?? []) {
        into.add(`param.${p.name}`);
        walk(p.schema, `param.${p.name}`, into);
      }
      const body = (op.requestBody as Json | undefined)?.content as Json | undefined;
      if (body) walk((body['application/json'] as Json).schema, 'body', into);
      for (const [status, res] of Object.entries(op.responses as Json)) {
        into.add(`status.${status}`);
        const content = (res as Json).content as Json | undefined;
        const json = content?.['application/json'] as Json | undefined;
        if (json) walk(json.schema, `response.${status}`, into);
      }
      out[`${method.toUpperCase()} ${path}`] = [...into].sort();
    }
  }
  return out;
}

/** What a later surface lost against an earlier one: each is a breaking change. */
export function removedFrom(published: Record<string, string[]>, current: Record<string, string[]>): string[] {
  const lost: string[] = [];
  for (const [op, items] of Object.entries(published)) {
    const now = current[op];
    if (!now) { lost.push(`${op} (the whole operation)`); continue; }
    const have = new Set(now);
    for (const item of items) if (!have.has(item)) lost.push(`${op}: ${item}`);
  }
  return lost;
}
