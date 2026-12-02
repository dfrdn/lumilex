import { describe, expect, it } from 'vitest';
import { decodeCursor, encodeCursor, pageOf, parsePaging, MAX_LIMIT } from './paging';

const q = (s: string) => new URLSearchParams(s);

describe('parsePaging', () => {
  it('defaults to 50 from the start', () => {
    expect(parsePaging(q(''))).toEqual({ ok: true, page: { limit: 50, after: null, updatedSince: null } });
  });

  it('takes 1 to 200 and refuses the rest', () => {
    expect(parsePaging(q('limit=1')).ok).toBe(true);
    expect(parsePaging(q(`limit=${MAX_LIMIT}`)).ok).toBe(true);
    for (const bad of ['0', '201', '-1', '1.5', 'ten', '']) {
      const r = parsePaging(q(`limit=${bad}`));
      expect(r.ok, bad).toBe(false);
    }
  });

  it('reads back a cursor it issued, and refuses one it did not', () => {
    const r = parsePaging(q(`cursor=${encodeCursor('task-1')}`));
    expect(r.ok && r.page.after).toBe('task-1');
    expect(parsePaging(q('cursor=not*base64')).ok).toBe(false);
    expect(parsePaging(q(`cursor=${Buffer.from('{"x":1}').toString('base64url')}`)).ok).toBe(false);
  });

  it('normalises updated_since and refuses nonsense', () => {
    const r = parsePaging(q('updated_since=2026-12-01'));
    expect(r.ok && r.page.updatedSince).toBe('2026-12-01T00:00:00.000Z');
    expect(parsePaging(q('updated_since=yesterday')).ok).toBe(false);
  });
});

describe('cursors', () => {
  it('round-trip strings and numbers', () => {
    expect(decodeCursor(encodeCursor('a,b(c)'))).toBe('a,b(c)');
    expect(decodeCursor(encodeCursor(42))).toBe(42);
  });
});

describe('pageOf', () => {
  const rows = Array.from({ length: 5 }, (_, i) => ({ id: `r${i}` }));

  it('returns the page and a cursor when there is more', () => {
    const page = pageOf(rows, 3, (r) => r.id, (r) => r.id);
    expect(page.data).toEqual(['r0', 'r1', 'r2']);
    expect(decodeCursor(page.next_cursor!)).toBe('r2');
  });

  it('returns no cursor on the last page', () => {
    expect(pageOf(rows, 5, (r) => r.id, (r) => r.id).next_cursor).toBeNull();
    expect(pageOf([], 5, (r: { id: string }) => r.id, (r) => r).next_cursor).toBeNull();
  });

  it('walks a set exactly once', () => {
    const all = Array.from({ length: 250 }, (_, i) => `k${String(i).padStart(4, '0')}`);
    const seen: string[] = [];
    let after: string | null = null;
    for (let guard = 0; guard < 10; guard++) {
      const slice = all.filter((k) => after === null || k > after).slice(0, 101);
      const page = pageOf(slice, 100, (k) => k, (k) => k);
      seen.push(...page.data);
      if (!page.next_cursor) break;
      after = decodeCursor(page.next_cursor) as string;
    }
    expect(seen).toEqual(all);
  });
});
