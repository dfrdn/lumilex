import type { z } from 'zod';
import type { Scope } from '@/lib/apps/scopes';
import type { ProblemCode } from './problem';
import type { RecordRules } from './record-scope';

/*
 * One /api/v1 endpoint, declared once (docs/rfcs/0001-implementation-spec.md,
 * D3). Pure: the OpenAPI document is generated from these declarations
 * (scripts/generate-openapi.ts), and every route file wraps its handler in
 * `withApi(endpoint, …)` (lib/api/v1/with-api.ts), which checks the scope the
 * declaration names before the handler runs. `scope` is required by the type,
 * so a handler cannot be written without saying what it reaches.
 *
 * `authenticated` is the one non-scope: any valid key, for `meta` and `me`,
 * which say who is calling and reach no firm records.
 */

export type EndpointScope = Scope | 'authenticated';

export type HttpMethod = 'GET' | 'POST' | 'PATCH' | 'DELETE';

export interface EndpointDefinition<
  Q extends z.ZodType = z.ZodType,
  B extends z.ZodType = z.ZodType,
  R extends z.ZodType = z.ZodType,
> {
  /** Stable, the OpenAPI operationId. */
  id: string;
  method: HttpMethod;
  /** OpenAPI style, under /api/v1: '/tasks/{id}'. */
  path: string;
  scope: EndpointScope;
  summary: string;
  description?: string;
  tag: string;
  query?: Q;
  body?: B;
  /** The success body. For a redirect, the schema is unused. */
  response: R;
  /** 200 unless it creates (201) or redirects (302). */
  status?: 200 | 201 | 302;
  /** Lists take `limit`, `cursor` and (where it means something) `updated_since`. */
  paged?: boolean | 'no_updated_since';
  /** Hands out documents: also held to the firm's `contentPerMinute`. */
  content?: boolean;
  errors: readonly ProblemCode[];
  /** Invented values in the request and response shapes, shown in the OpenAPI document. */
  example?: { request?: unknown; response?: unknown };
  /**
   * How a call is held to the one record a panel's token is restricted to
   * (lib/api/v1/record-scope.ts). Absent: such a token is refused here.
   */
  recordScope?: RecordRules;
  /** The day it was added (YYYY-MM-DD). */
  since: string;
}

export function defineEndpoint<Q extends z.ZodType, B extends z.ZodType, R extends z.ZodType>(
  def: EndpointDefinition<Q, B, R>,
): EndpointDefinition<Q, B, R> {
  return def;
}

/** The Next.js path segment form of an OpenAPI path: '/tasks/{id}' → 'tasks/[id]'. */
export function routeDirOf(path: string): string {
  return path.replace(/^\//, '').replace(/\{(\w+)\}/g, '[$1]');
}
