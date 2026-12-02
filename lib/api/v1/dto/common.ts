import { z } from 'zod';

/*
 * What every /api/v1 record carries, and the rules every DTO in this folder
 * keeps (docs/rfcs/0001-implementation-spec.md, 0.8): an allowlist of fields,
 * never `select('*')`; snake_case; and never a TIN, an ID number, a salary,
 * notes or billing instructions. dto.test.ts holds every converter to that.
 */

export type Row = Record<string, unknown>;

export const timestamp = z.string().describe('ISO 8601 timestamp');
export const day = z.string().describe('YYYY-MM-DD');

export const str = (r: Row, k: string): string => (r[k] as string | null | undefined) ?? '';
export const optStr = (r: Row, k: string): string | null => {
  const v = r[k];
  return typeof v === 'string' && v !== '' ? v : null;
};
export const strs = (r: Row, k: string): string[] => (Array.isArray(r[k]) ? (r[k] as unknown[]).filter((x): x is string => typeof x === 'string') : []);
export const num = (r: Row, k: string): number | null => {
  const v = r[k];
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

/** When a legacy text-PK row last changed: the edit stamp its trigger keeps, else when it was made. */
export function updatedAt(r: Row): string | null {
  return optStr(r, 'notion_last_edited_at') ?? optStr(r, 'created_time');
}

/**
 * The PostgREST filter for `updated_since` on a legacy text-PK table: changed
 * at or after the time, or made at or after it. A row's creation never comes
 * after its last edit, so the second arm only matters when it was never edited.
 */
export function updatedSinceFilter(iso: string): string {
  return `notion_last_edited_at.gte.${iso},created_time.gte.${iso}`;
}

/** Strip PostgREST's delimiters from a value bound into an `or()` filter. */
export function orSafe(value: string): string {
  return value.replace(/[,()"'\\]/g, '');
}
