/*
 * A small typed client for the Lumilex API: a bearer key (an internal app's)
 * or an access token (a connected app's, from TokenStore in connect.ts),
 * problem+json errors, and cursor paging. Nothing else is needed to call
 * /api/v1.
 */

export interface Problem {
  type: string;
  title: string;
  status: number;
  code: string;
  detail?: string;
  request_id: string;
}

export class LumilexError extends Error {
  readonly status: number;
  readonly code: string;
  readonly requestId: string | null;

  constructor(status: number, problem: Partial<Problem>) {
    super(`${status} ${problem.code ?? 'error'}: ${problem.detail ?? problem.title ?? 'request failed'}`);
    this.status = status;
    this.code = problem.code ?? 'unknown';
    this.requestId = problem.request_id ?? null;
  }
}

export interface Page<T> {
  data: T[];
  next_cursor: string | null;
}

export type Query = Record<string, string | number | undefined>;

export interface Lumilex {
  get<T>(path: string, query?: Query): Promise<T>;
  /** Every item of a list, following `next_cursor` page by page. */
  all<T>(path: string, query?: Query): AsyncGenerator<T>;
}

/** A key, or something that hands out the current access token. */
export type Credential = string | (() => Promise<string>);

export function lumilex(baseUrl: string, credential: Credential, timeoutMs = 4_000): Lumilex & { post<T>(path: string, body: unknown): Promise<T> } {
  const bearer = async () => (typeof credential === 'string' ? credential : credential());
  const call = async <T>(method: 'GET' | 'POST', path: string, query: Query = {}, payload?: unknown): Promise<T> => {
    const url = new URL(`/api/v1${path}`, baseUrl);
    for (const [k, v] of Object.entries(query)) if (v !== undefined) url.searchParams.set(k, String(v));
    const res = await fetch(url, {
      method,
      headers: {
        Authorization: `Bearer ${await bearer()}`,
        Accept: 'application/json',
        ...(payload === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new LumilexError(res.status, body as Partial<Problem>);
    return body as T;
  };
  const get = <T>(path: string, query: Query = {}) => call<T>('GET', path, query);
  const post = <T>(path: string, payload: unknown) => call<T>('POST', path, {}, payload);
  async function* all<T>(path: string, query: Query = {}): AsyncGenerator<T> {
    let cursor: string | undefined;
    do {
      const page: Page<T> = await get<Page<T>>(path, { ...query, limit: 200, cursor });
      yield* page.data;
      cursor = page.next_cursor ?? undefined;
    } while (cursor);
  }
  return { get, all, post };
}
