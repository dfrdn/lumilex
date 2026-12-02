import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { endpoints } from './endpoints';
import type { EndpointDefinition } from './endpoint';
import { buildOpenApi } from './openapi';

const defs = Object.values(endpoints) as EndpointDefinition[];

/** Every key the example carries is one the schema declares, at every level. */
function undeclared(schema: z.ZodType, value: unknown, at = ''): string[] {
  if (schema instanceof z.ZodOptional || schema instanceof z.ZodNullable) {
    return value === undefined || value === null ? [] : undeclared(schema.unwrap() as z.ZodType, value, at);
  }
  if (schema instanceof z.ZodArray && Array.isArray(value)) {
    return value.flatMap((v, i) => undeclared(schema.element as z.ZodType, v, `${at}[${i}]`));
  }
  if (schema instanceof z.ZodObject && value && typeof value === 'object') {
    const shape = schema.shape as Record<string, z.ZodType>;
    return Object.entries(value as Record<string, unknown>).flatMap(([k, v]) =>
      k in shape ? undeclared(shape[k], v, `${at}.${k}`) : [`${at}.${k}`],
    );
  }
  return [];
}

describe('OpenAPI examples', () => {
  it('every endpoint with a JSON body or response shows an example of it', () => {
    for (const def of defs) {
      if (def.status !== 302) expect(def.example?.response, def.id).toBeDefined();
      if (def.body) expect(def.example?.request, def.id).toBeDefined();
    }
  });

  it('every example parses against its endpoint’s own schema, with no field the schema lacks', () => {
    for (const def of defs) {
      const response = JSON.parse(JSON.stringify(def.example?.response ?? null));
      if (def.example?.response !== undefined) {
        expect(def.response.safeParse(response).success, `${def.id} response`).toBe(true);
        expect(undeclared(def.response, response), `${def.id} response`).toEqual([]);
      }
      if (def.body && def.example?.request !== undefined) {
        expect(def.body.safeParse(def.example.request).success, `${def.id} request`).toBe(true);
      }
    }
  });

  it('the document carries them under the media type', () => {
    const doc = buildOpenApi() as { paths: Record<string, Record<string, { responses: Record<string, { content?: Record<string, { example?: unknown }> }> }>> };
    const task = doc.paths['/api/v1/tasks'].post;
    expect(task.responses['201'].content?.['application/json'].example).toBeDefined();
    expect(JSON.stringify(doc)).not.toMatch(/eyJ[A-Za-z0-9_-]{10,}\./);
  });
});
