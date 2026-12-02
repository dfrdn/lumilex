import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildOpenApi, removedFrom, surface } from './openapi';

/*
 * spec.snapshot.json is the API as published. Adding to it is fine; taking
 * anything away — an operation, a field, an enum value, a status, a scope —
 * breaks someone's integration, and belongs in a v2.
 */

const published = JSON.parse(readFileSync(join(process.cwd(), 'lib/api/v1/spec.snapshot.json'), 'utf8')) as Record<string, string[]>;
const current = surface(buildOpenApi());

describe('the published API', () => {
  it('still offers everything it has published', () => {
    expect(removedFrom(published, current)).toEqual([]);
  });

  it('notices a field taken away (negative control)', () => {
    const op = 'GET /api/v1/tasks/{id}';
    const without = { ...current, [op]: current[op].filter((x) => x !== 'response.200.due_date') };
    expect(removedFrom(published, without)).toEqual([`${op}: response.200.due_date`]);
  });

  it('notices an operation taken away, and a changed scope (negative controls)', () => {
    const rest = Object.fromEntries(Object.entries(current).filter(([op]) => op !== 'GET /api/v1/people'));
    expect(removedFrom(published, rest)).toEqual(['GET /api/v1/people (the whole operation)']);
    const rescoped = { ...current, 'GET /api/v1/people': current['GET /api/v1/people'].map((x) => (x.startsWith('scope=') ? 'scope=matters:read' : x)) };
    expect(removedFrom(published, rescoped)).toEqual(['GET /api/v1/people: scope=people:read']);
  });

  it('documents the problems it answers with, by code', () => {
    const doc = buildOpenApi() as { paths: Record<string, Record<string, { responses: Record<string, { 'x-lumilex-codes'?: string[] }> }>> };
    expect(doc.paths['/api/v1/tasks'].post.responses['403']['x-lumilex-codes']).toEqual(
      expect.arrayContaining(['scope_missing', 'scope_not_granted', 'app_suspended']),
    );
  });
});
