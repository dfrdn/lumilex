/*
 * Keyset paging for /api/v1 lists (docs/rfcs/0001-implementation-spec.md, 0.8).
 * Pure. A page is at most 200 rows, ordered by one unique key, and the cursor
 * is that key of the last row, opaque to the caller. PostgREST's silent
 * 1,000-row cap is never reached, and a row inserted mid-walk never shifts
 * the rows after it the way an offset would.
 */

export const DEFAULT_LIMIT = 50;
export const MAX_LIMIT = 200;

export interface PageRequest {
  limit: number;
  /** The key to start after, or null for the first page. */
  after: string | number | null;
  /** ISO timestamp: only rows changed at or after it. */
  updatedSince: string | null;
}

export type PageParse = { ok: true; page: PageRequest } | { ok: false; problems: { pointer: string; detail: string }[] };

export function encodeCursor(key: string | number): string {
  return Buffer.from(JSON.stringify({ k: key }), 'utf8').toString('base64url');
}

export function decodeCursor(cursor: string): string | number | null {
  if (!/^[A-Za-z0-9_-]{1,700}$/.test(cursor)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as { k?: unknown };
    return typeof parsed.k === 'string' || (typeof parsed.k === 'number' && Number.isFinite(parsed.k)) ? parsed.k : null;
  } catch {
    return null;
  }
}

/** `limit`, `cursor` and `updated_since` from a query string. */
export function parsePaging(params: URLSearchParams): PageParse {
  const problems: { pointer: string; detail: string }[] = [];

  let limit = DEFAULT_LIMIT;
  const rawLimit = params.get('limit');
  if (rawLimit !== null) {
    const n = Number(rawLimit);
    if (!/^\d+$/.test(rawLimit) || n < 1 || n > MAX_LIMIT) {
      problems.push({ pointer: '/limit', detail: `limit is a whole number from 1 to ${MAX_LIMIT}` });
    } else {
      limit = n;
    }
  }

  let after: string | number | null = null;
  const rawCursor = params.get('cursor');
  if (rawCursor !== null && rawCursor !== '') {
    after = decodeCursor(rawCursor);
    if (after === null) problems.push({ pointer: '/cursor', detail: 'cursor is not one this API issued' });
  }

  let updatedSince: string | null = null;
  const rawSince = params.get('updated_since');
  if (rawSince !== null && rawSince !== '') {
    const t = Date.parse(rawSince);
    if (!/^\d{4}-\d{2}-\d{2}/.test(rawSince) || Number.isNaN(t)) {
      problems.push({ pointer: '/updated_since', detail: 'updated_since is an ISO 8601 date or timestamp' });
    } else {
      updatedSince = new Date(t).toISOString();
    }
  }

  return problems.length > 0 ? { ok: false, problems } : { ok: true, page: { limit, after, updatedSince } };
}

export interface Page<T> {
  data: T[];
  next_cursor: string | null;
}

/**
 * The page from `rows`, fetched with `limit + 1` so the extra row says whether
 * there is another page. `key` reads the ordering key off a row.
 */
export function pageOf<R, T>(rows: readonly R[], limit: number, key: (row: R) => string | number, toDto: (row: R) => T): Page<T> {
  const more = rows.length > limit;
  const kept = more ? rows.slice(0, limit) : rows;
  return {
    data: kept.map(toDto),
    next_cursor: more && kept.length > 0 ? encodeCursor(key(kept[kept.length - 1])) : null,
  };
}
