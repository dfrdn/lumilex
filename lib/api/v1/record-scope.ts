/*
 * A token restricted to one record (docs/rfcs/0001-implementation-spec.md,
 * H3). A panel's context is traded for an access token whose
 * `meta.record_scope` names the record it was opened beside — a matter (a
 * deliverable's own matter counts), a client, a subject, or a deliverable
 * with no matter. Pure: withApi asks it before every call such a token
 * makes, and record-scope.test.ts holds the matrix.
 *
 * It fails closed. Each endpoint says how a call of it relates to each kind of
 * record; an endpoint that says nothing is refused, so a new endpoint is out
 * of reach until somebody decides how it is scoped. The check is in addition
 * to RLS, never instead of it: the token still acts as the viewer, and the
 * database still decides which rows they see.
 */

export const RECORD_SCOPE_TYPES = ['matter', 'client', 'subject', 'deliverable'] as const;
export type RecordScopeType = (typeof RECORD_SCOPE_TYPES)[number];

export interface RecordScope {
  type: RecordScopeType;
  id: string;
}

/**
 * How one endpoint is held to one kind of record:
 *   param   the path parameter is the record's id;
 *   query   a list, admitted only filtered to the record (the query parameter equals its id);
 *   lookup  the row the path names belongs to the record: `column` of `table`, keyed by `key`,
 *           read as the viewer.
 */
export type RecordRule =
  | { param: string }
  | { query: string }
  | { lookup: { table: string; key: string; column: string } };

/** `'any'`: the endpoint reaches no firm record (who is calling, what the instance is). */
export type RecordRules = 'any' | Partial<Record<RecordScopeType, RecordRule>>;

export function recordScopeOf(meta: Record<string, unknown> | null | undefined): RecordScope | null {
  const raw = meta?.record_scope;
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.type !== 'string' || !(RECORD_SCOPE_TYPES as readonly string[]).includes(r.type)) return null;
  if (typeof r.id !== 'string' || r.id.length === 0) return null;
  return { type: r.type as RecordScopeType, id: r.id };
}

/** Whether a token's metadata claims a record scope at all, well-formed or not: a malformed one must refuse, never widen. */
export function claimsRecordScope(meta: Record<string, unknown> | null | undefined): boolean {
  return !!meta && Object.prototype.hasOwnProperty.call(meta, 'record_scope');
}

export type RecordDecision =
  | { ok: true }
  | { ok: false }
  | { ok: 'lookup'; table: string; key: string; column: string; id: string };

export function decideRecordScope(input: {
  rules: RecordRules | undefined;
  scope: RecordScope;
  method: string;
  params: Record<string, string>;
  query: Record<string, string>;
}): RecordDecision {
  const { rules, scope } = input;
  if (input.method !== 'GET') return { ok: false };
  if (rules === 'any') return { ok: true };
  const rule = rules?.[scope.type];
  if (!rule) return { ok: false };
  if ('param' in rule) return { ok: input.params[rule.param] === scope.id };
  if ('query' in rule) return { ok: input.query[rule.query] === scope.id };
  const id = input.params.id;
  if (!id) return { ok: false };
  return { ok: 'lookup', ...rule.lookup, id };
}

/** The record scope a context's record becomes: a deliverable on a matter opens the matter. */
export function recordScopeFor(rec: { type: string; id: string; matter_id?: string }): RecordScope | null {
  switch (rec.type) {
    case 'matter':
    case 'client':
    case 'subject':
      return { type: rec.type, id: rec.id };
    case 'deliverable':
      return rec.matter_id ? { type: 'matter', id: rec.matter_id } : { type: 'deliverable', id: rec.id };
    default:
      return null;
  }
}
