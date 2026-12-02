import * as http from 'node:http';
import * as https from 'node:https';
import { lookup as dnsLookup, type LookupAddress } from 'node:dns';
import type { LookupFunction } from 'node:net';

/*
 * The only way a request leaves the instance for an app's server
 * (docs/rfcs/0001-implementation-spec.md, E3). `npm run verify:outbound`
 * (scripts/audit-outbound.ts) fails on any other fetch or https.request under
 * lib/apps, lib/events, lib/webhooks, lib/oauth or the app crons.
 *
 * Two checks, because a URL that looks safe can still resolve somewhere that
 * is not:
 *
 *   checkOutboundUrl   when an endpoint is saved, and again before each send:
 *                      https on 443, no userinfo, a DNS name (never an IP
 *                      literal), on a host the firm consented to (the host
 *                      itself or a subdomain of it), and not the instance's
 *                      own address or a firm's.
 *   safeFetch          at send time: the name is resolved here, every address
 *                      it resolves to must be public, and the connection is
 *                      pinned to the vetted address — so a name that resolved
 *                      to a public address at check time and to 169.254.169.254
 *                      a second later (DNS rebinding) never reaches the
 *                      second. SNI and the Host header keep the name. No
 *                      redirect is followed (a 3xx is a failure), no cookie
 *                      sent, and the response body is read up to a cap and
 *                      thrown away. The timeout is a deadline on the whole
 *                      request, not an idle timer: a receiver that answers a
 *                      byte at a time cannot hold the sender past it.
 */

const HOSTNAME = /^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)(\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;
const IPV4_LITERAL = /^\d{1,3}(\.\d{1,3}){3}$/;
/** Names that never mean a server on the internet. */
const SPECIAL_SUFFIXES = ['localhost', 'local', 'internal', 'arpa', 'invalid', 'test', 'example', 'onion'];

export const MAX_OUTBOUND_URL_LENGTH = 2000;

export type OutboundUrlCheck =
  | { ok: true; url: string; host: string }
  | { ok: false; problem: string };

function hostAllowed(host: string, allowed: string[]): boolean {
  return allowed.some((a) => {
    const h = a.trim().toLowerCase();
    return h.length > 0 && (host === h || host.endsWith(`.${h}`));
  });
}

/** Pure. `instanceHosts` are the platform's own hostname and every firm_domains host. */
export function checkOutboundUrl(
  raw: string,
  allowedHosts: string[],
  opts: { instanceHosts?: string[] } = {},
): OutboundUrlCheck {
  if (typeof raw !== 'string' || raw.length === 0) return { ok: false, problem: 'A URL is required.' };
  if (raw.length > MAX_OUTBOUND_URL_LENGTH) return { ok: false, problem: `At most ${MAX_OUTBOUND_URL_LENGTH} characters.` };
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return { ok: false, problem: 'Not a URL.' };
  }
  if (u.protocol !== 'https:') return { ok: false, problem: 'Only https:// addresses.' };
  if (u.username || u.password) return { ok: false, problem: 'No user name or password in the address.' };
  // The URL parser drops an explicit :443, so anything left is another port.
  if (u.port !== '' || /^https:\/\/[^/?#]*:\d*(?:[/?#]|$)/i.test(raw)) return { ok: false, problem: 'Only the standard https port (443), written without a port.' };
  const host = u.hostname.toLowerCase();
  if (host.startsWith('[') || IPV4_LITERAL.test(host) || host.includes(':')) {
    return { ok: false, problem: 'A host name, not an IP address.' };
  }
  if (!HOSTNAME.test(host)) return { ok: false, problem: 'Not a host name such as hooks.example.com.' };
  const tld = host.split('.').pop() ?? '';
  if (host === 'localhost' || SPECIAL_SUFFIXES.includes(tld)) return { ok: false, problem: 'Not a host on the internet.' };
  if ((opts.instanceHosts ?? []).some((h) => h.toLowerCase().split(':')[0] === host)) {
    return { ok: false, problem: 'Not this instance’s own address, or a firm’s.' };
  }
  if (!hostAllowed(host, allowedHosts)) {
    return { ok: false, problem: `${host} is not a host this app was approved to send to.` };
  }
  u.hash = '';
  return { ok: true, url: u.href, host };
}

function parseV4(ip: string): number[] | null {
  if (!IPV4_LITERAL.test(ip)) return null;
  const parts = ip.split('.').map(Number);
  return parts.every((p) => p >= 0 && p <= 255) ? parts : null;
}

function v4Public(p: number[]): boolean {
  const [a, b, c] = p;
  if (a === 0 || a === 10 || a === 127) return false;
  if (a === 100 && b >= 64 && b <= 127) return false;
  if (a === 169 && b === 254) return false;
  if (a === 172 && b >= 16 && b <= 31) return false;
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return false;
  if (a === 192 && b === 168) return false;
  if (a === 198 && (b === 18 || b === 19)) return false;
  if (a === 198 && b === 51 && c === 100) return false;
  if (a === 203 && b === 0 && c === 113) return false;
  if (a >= 224) return false;
  return true;
}

/** Eight 16-bit groups, or null when it is not an IPv6 address. */
function parseV6(ip: string): number[] | null {
  let s = ip.toLowerCase();
  const zone = s.indexOf('%');
  if (zone >= 0) s = s.slice(0, zone);
  if (!s.includes(':')) return null;
  let tail: number[] = [];
  const last = s.lastIndexOf(':');
  const end = s.slice(last + 1);
  if (end.includes('.')) {
    const v4 = parseV4(end);
    if (!v4) return null;
    tail = [(v4[0] << 8) | v4[1], (v4[2] << 8) | v4[3]];
    s = s.slice(0, last + 1);
    if (!s.endsWith('::')) s = s.slice(0, -1);
  }
  const halves = s.split('::');
  if (halves.length > 2) return null;
  const read = (part: string) => (part === '' ? [] : part.split(':'));
  const toNum = (g: string) => (/^[0-9a-f]{1,4}$/.test(g) ? parseInt(g, 16) : NaN);
  const head = read(halves[0]).map(toNum);
  const rest = (halves.length === 2 ? read(halves[1]) : []).map(toNum);
  if ([...head, ...rest].some(Number.isNaN)) return null;
  const want = 8 - tail.length;
  if (halves.length === 1) return head.length === want ? [...head, ...tail] : null;
  const fill = want - head.length - rest.length;
  if (fill < 1) return null;
  return [...head, ...new Array<number>(fill).fill(0), ...rest, ...tail];
}

/** Pure. Whether an address is one an outbound request may connect to. */
export function isPublicAddress(ip: string): boolean {
  const v4 = parseV4(ip);
  if (v4) return v4Public(v4);
  const g = parseV6(ip);
  if (!g) return false;
  if (g.every((x) => x === 0)) return false; // ::
  if (g.slice(0, 7).every((x) => x === 0) && g[7] === 1) return false; // ::1
  if (g.slice(0, 6).every((x) => x === 0)) return false; // ::/96, the old v4-compatible form
  if (g.slice(0, 5).every((x) => x === 0) && g[5] === 0xffff) return false; // ::ffff:0:0/96, v4-mapped
  if (g[0] === 0x64 && g[1] === 0xff9b && g.slice(2, 6).every((x) => x === 0)) return false; // 64:ff9b::/96
  if (g[0] === 0x64 && g[1] === 0xff9b && g[2] === 1) return false; // 64:ff9b:1::/48, local NAT64
  if ((g[0] & 0xfe00) === 0xfc00) return false; // fc00::/7
  if ((g[0] & 0xffc0) === 0xfe80) return false; // fe80::/10
  if ((g[0] & 0xff00) === 0xff00) return false; // ff00::/8, multicast
  if (g[0] === 0x2001 && g[1] === 0x0db8) return false; // documentation
  if (g[0] === 0x0100 && g.slice(1, 4).every((x) => x === 0)) return false; // 100::/64, discard
  if (g[0] === 0x2002) {
    // 6to4: the next 32 bits are an IPv4 address, held to the IPv4 rule.
    return v4Public([g[1] >> 8, g[1] & 0xff, g[2] >> 8, g[2] & 0xff]);
  }
  return true;
}

export type SafeFetchResult =
  | { ok: true; status: number; ms: number; body?: Buffer; contentType?: string }
  | { ok: false; kind: 'refused_url' | 'blocked_target' | 'timeout' | 'network' | 'too_large'; message: string; ms: number };

type Resolver = (host: string) => Promise<LookupAddress[]>;

const systemResolver: Resolver = (host) =>
  new Promise((resolve, reject) => {
    dnsLookup(host, { all: true, verbatim: true }, (err, addresses) => (err ? reject(err) : resolve(addresses)));
  });

class BlockedTarget extends Error {}

export interface SafeFetchOptions {
  allowedHosts: string[];
  instanceHosts?: string[];
  maxBytes?: number;
  timeoutMs?: number;
  /** Tests only: resolve names without the network. */
  resolver?: Resolver;
  /** Tests only: open the request against a local server instead of the vetted address. */
  request?: typeof https.request;
  /** Keep the response body (up to `maxBytes`; past it the answer is `too_large`) instead of throwing it away. */
  readBody?: boolean;
}

/**
 * The apps probe's stand-in for a publisher's server (scripts/apps-probe.ts).
 * A manifest fetched from, or a webhook sent to, a host under this suffix
 * goes, when and only when the dev server was started with
 * PROBE_MANIFEST_ORIGIN naming a loopback http address and is not a
 * production build, to the fixture server at that address. Every other host
 * takes the ordinary path: a name under localtest.me resolves to 127.0.0.1
 * and is refused as a private address. outbound-url.test.ts holds each guard.
 */
export const PROBE_FIXTURE_SUFFIX = '.apps.localtest.me';

function probeFixtureOrigin(): URL | null {
  if (process.env.NODE_ENV === 'production') return null;
  const raw = process.env.PROBE_MANIFEST_ORIGIN?.trim();
  if (!raw) return null;
  try {
    const u = new URL(raw);
    return u.protocol === 'http:' && (u.hostname === '127.0.0.1' || u.hostname === 'localhost') ? u : null;
  } catch {
    return null;
  }
}

/** For a probe fixture host on a dev server in probe mode: a resolver and a request that reach the fixture. */
export function probeFixtureTransport(host: string): Pick<SafeFetchOptions, 'resolver' | 'request'> | null {
  const origin = probeFixtureOrigin();
  if (!origin || !host.endsWith(PROBE_FIXTURE_SUFFIX)) return null;
  const request = ((options: https.RequestOptions, cb?: (res: http.IncomingMessage) => void) =>
    http.request({
      host: origin.hostname, port: Number(origin.port || 80), path: `/${options.hostname}${options.path}`,
      method: options.method, headers: options.headers, timeout: options.timeout,
    }, cb)) as unknown as typeof https.request;
  // A documentation-free public address: the checks pass, and the connection goes to the fixture.
  return { resolver: async () => [{ address: '93.184.216.34', family: 4 }], request };
}

export const OUTBOUND_USER_AGENT = 'Lumilex-Webhooks/1';

/** POST (or any method) to a vetted URL, connected to a vetted address. Never throws. */
export async function safeFetch(
  url: string,
  init: { method?: string; headers?: Record<string, string>; body?: string },
  opts: SafeFetchOptions,
): Promise<SafeFetchResult> {
  const started = Date.now();
  const ms = () => Date.now() - started;
  const checked = checkOutboundUrl(url, opts.allowedHosts, { instanceHosts: opts.instanceHosts });
  if (!checked.ok) return { ok: false, kind: 'refused_url', message: checked.problem, ms: ms() };

  const resolver = opts.resolver ?? systemResolver;
  const maxBytes = opts.maxBytes ?? 64 * 1024;
  const timeoutMs = opts.timeoutMs ?? 10_000;

  // Resolve first, so a blocked target is told apart from a network failure
  // and nothing is opened towards it.
  let vetted: LookupAddress[];
  try {
    const addresses = await resolver(checked.host);
    if (addresses.length === 0) return { ok: false, kind: 'network', message: 'the name resolves to nothing', ms: ms() };
    const bad = addresses.find((a) => !isPublicAddress(a.address));
    if (bad) return { ok: false, kind: 'blocked_target', message: `${checked.host} resolves to a private address`, ms: ms() };
    vetted = addresses;
  } catch (err) {
    return { ok: false, kind: 'network', message: `could not resolve ${checked.host}: ${(err as Error).message}`.slice(0, 300), ms: ms() };
  }

  // The socket asks again; answer with what was vetted, never a fresh lookup.
  const pinned: LookupFunction = (_host, options, callback) => {
    const all = typeof options === 'object' && options !== null && (options as { all?: boolean }).all;
    if (vetted.some((a) => !isPublicAddress(a.address))) {
      (callback as (e: Error) => void)(new BlockedTarget('private address'));
      return;
    }
    if (all) (callback as (e: null, a: LookupAddress[]) => void)(null, vetted);
    else (callback as (e: null, a: string, f: number) => void)(null, vetted[0].address, vetted[0].family);
  };

  const target = new URL(checked.url);
  const body = init.body ?? '';
  const open = opts.request ?? https.request;
  return new Promise<SafeFetchResult>((resolve) => {
    let settled = false;
    const clock: { timer?: ReturnType<typeof setTimeout> } = {};
    const done = (r: SafeFetchResult) => {
      if (settled) return;
      settled = true;
      if (clock.timer) clearTimeout(clock.timer);
      resolve(r);
    };
    const req = open(
      {
        protocol: 'https:',
        hostname: target.hostname,
        servername: target.hostname,
        port: 443,
        path: `${target.pathname}${target.search}`,
        method: init.method ?? 'POST',
        agent: false,
        lookup: pinned,
        headers: {
          ...init.headers,
          'User-Agent': OUTBOUND_USER_AGENT,
          'Content-Length': String(Buffer.byteLength(body)),
        },
        timeout: timeoutMs,
      },
      (res) => {
        let seen = 0;
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => {
          seen += chunk.length;
          if (opts.readBody && seen <= maxBytes) chunks.push(chunk);
          if (seen > maxBytes && opts.readBody) {
            res.destroy();
            done({ ok: false, kind: 'too_large', message: `the response passed ${maxBytes} bytes`, ms: ms() });
            return;
          }
          if (seen > maxBytes) {
            // The answer is the status line; the body is thrown away either way.
            res.destroy();
            if (res.statusCode) done({ ok: true, status: res.statusCode, ms: ms() });
            else done({ ok: false, kind: 'too_large', message: `the response passed ${maxBytes} bytes`, ms: ms() });
          }
        });
        res.on('end', () => done({
          ok: true,
          status: res.statusCode ?? 0,
          ms: ms(),
          ...(opts.readBody ? { body: Buffer.concat(chunks), contentType: String(res.headers['content-type'] ?? '') } : {}),
        }));
        res.on('error', (e) => done({ ok: false, kind: 'network', message: e.message.slice(0, 300), ms: ms() }));
      },
    );
    const timedOut = () => {
      done({ ok: false, kind: 'timeout', message: `no answer within ${timeoutMs} ms`, ms: ms() });
      req.destroy();
    };
    clock.timer = setTimeout(timedOut, timeoutMs);
    req.on('timeout', timedOut);
    req.on('error', (e) => {
      if (e instanceof BlockedTarget) done({ ok: false, kind: 'blocked_target', message: 'private address', ms: ms() });
      else done({ ok: false, kind: 'network', message: e.message.slice(0, 300), ms: ms() });
    });
    req.end(body);
  });
}
