import { z } from 'zod';

/*
 * Every /api/v1 error is RFC 9457 problem+json with a stable `code`
 * (docs/rfcs/0001-implementation-spec.md, 0.8). Pure. docs/developers/errors.md
 * lists the same codes with what to do about each.
 *
 * `not_found` is the same answer for "there is no such record" and "the
 * app's access does not reach it": telling them apart would tell an app what
 * exists outside its grant.
 */

export const PROBLEMS = {
  token_malformed: { status: 401, title: 'The Authorization header does not carry a Lumilex API key' },
  token_invalid: { status: 401, title: 'This key is not recognised' },
  token_expired: { status: 401, title: 'This key has expired' },
  token_revoked: { status: 401, title: 'This key was revoked' },
  scope_missing: { status: 403, title: 'This key was not given the scope this call needs' },
  scope_not_granted: { status: 403, title: 'The firm no longer grants this app the scope this call needs' },
  record_out_of_scope: { status: 403, title: 'This token reaches only the record its panel was opened beside' },
  app_suspended: { status: 403, title: 'This app is suspended or blocked' },
  agent_not_permitted: { status: 403, title: 'This agent may not file suggestions in this firm' },
  app_not_installed: { status: 404, title: 'What this call reaches is not installed in this firm' },
  not_found: { status: 404, title: 'Not found' },
  validation_failed: { status: 400, title: 'The request is not valid' },
  webhook_not_allowed: { status: 422, title: 'This endpoint is outside what the firm approved for this app' },
  rate_limited: { status: 429, title: 'Too many calls this minute' },
  idempotency_conflict: { status: 409, title: 'This Idempotency-Key was used for a different request' },
  idempotency_in_progress: { status: 409, title: 'A request with this Idempotency-Key is still running' },
  misdirected_host: { status: 421, title: 'This key belongs to a firm served at another address' },
  internal_error: { status: 500, title: 'Something went wrong on our side' },
} as const satisfies Record<string, { status: number; title: string }>;

export type ProblemCode = keyof typeof PROBLEMS;

export const PROBLEM_CODES = Object.keys(PROBLEMS) as ProblemCode[];

export interface ProblemDetail {
  detail?: string;
  /** For validation_failed: JSON pointers into the query or body, with what is wrong. */
  errors?: { pointer: string; detail: string }[];
  required_scope?: string;
  consent_url?: string;
  retry_after?: number;
}

/** Thrown inside a handler to answer with a problem. */
export class ApiProblem extends Error {
  readonly code: ProblemCode;
  readonly extra: ProblemDetail;
  constructor(code: ProblemCode, extra: ProblemDetail = {}) {
    super(extra.detail ?? PROBLEMS[code].title);
    this.name = 'ApiProblem';
    this.code = code;
    this.extra = extra;
  }
}

export const problemSchema = z.object({
  type: z.string(),
  title: z.string(),
  status: z.number().int(),
  code: z.enum(PROBLEM_CODES as [ProblemCode, ...ProblemCode[]]),
  detail: z.string().optional(),
  request_id: z.string(),
  errors: z.array(z.object({ pointer: z.string(), detail: z.string() })).optional(),
  required_scope: z.string().optional(),
  consent_url: z.string().optional(),
  retry_after: z.number().int().optional(),
});

export type ProblemBody = z.infer<typeof problemSchema>;

export function problemBody(code: ProblemCode, requestId: string, extra: ProblemDetail = {}): ProblemBody {
  const { status, title } = PROBLEMS[code];
  return {
    type: `https://lumilex.co/docs/api/errors#${code}`,
    title,
    status,
    code,
    request_id: requestId,
    ...extra,
  };
}
