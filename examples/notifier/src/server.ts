import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { Deduper, verifyDelivery } from './verify.ts';
import { lumilex, LumilexError } from './lumilex.ts';
import {
  checkCallback, discover, exchangeCode, loadSigningKey, publishedManifest, startAuthorization, TokenStore,
  type PendingAuthorization,
} from './connect.ts';
import { filedLine, hearingLine, isHandled, manilaDay, type CalendarItem, type Deliverable, type Envelope } from './lines.ts';

/*
 * The notifier: an outside service on the Lumilex public API and webhooks
 * only. Lumilex POSTs a signed event to /webhooks; for a hearing set or moved,
 * or a deliverable filed, this reads the record back through the API — under
 * the internal app's own access — and posts one line to a chat.
 *
 * It answers 2xx only once the line is posted, so a failure is retried by
 * Lumilex under the same webhook-id, and it acts on each id once. It never
 * logs a payload or a key: a log line names the event type and the delivery
 * id, nothing else.
 *
 * Two ways in. With LUMILEX_KEY it is an internal app: a key and an endpoint
 * secret made in Lumilex. Without it, it is a connected app: it serves its
 * manifest at /lumilex.json on PUBLIC_URL, /connect sends a partner to
 * Lumilex to install it, /oauth/callback exchanges the code, and it registers
 * its own endpoint and keeps the secret it is given (connect.ts).
 */

function need(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set (see .env.example)`);
  return value;
}

const lumilexUrl = need('LUMILEX_URL');
const SCOPES = ['calendar:read', 'deliverables:read', 'matters:read', 'webhooks:manage'];
const EVENTS = ['hearing.scheduled', 'hearing.rescheduled', 'deliverable.filed'];

interface Connected {
  publicUrl: string;
  clientId: string;
  manifest: Record<string, unknown>;
  discovery: Awaited<ReturnType<typeof discover>>;
  key: ReturnType<typeof loadSigningKey>;
  tokens: TokenStore;
  secretFile: string;
  pending: Map<string, PendingAuthorization>;
}

let connected: Connected | null = null;
let api: ReturnType<typeof lumilex>;
let secrets: string[];

if (process.env.LUMILEX_KEY) {
  api = lumilex(lumilexUrl, process.env.LUMILEX_KEY);
  secrets = [need('WEBHOOK_SECRET'), process.env.WEBHOOK_SECRET_PREVIOUS ?? ''].filter(Boolean);
} else {
  const publicUrl = new URL(need('PUBLIC_URL')).origin;
  const stateDir = process.env.STATE_DIR ?? '.notifier-state';
  mkdirSync(stateDir, { recursive: true, mode: 0o700 });
  const key = loadSigningKey(need('SIGNING_KEY_FILE'));
  const base = JSON.parse(readFileSync(new URL('../manifest.json', import.meta.url), 'utf8')) as Record<string, unknown>;
  const manifest = publishedManifest(base, publicUrl, key.publicJwk);
  const discovery = await discover(lumilexUrl);
  const tokens = new TokenStore(discovery, manifest.id as string, key, join(stateDir, 'tokens.json'));
  const secretFile = join(stateDir, 'webhook-secret');
  connected = { publicUrl, clientId: manifest.id as string, manifest, discovery, key, tokens, secretFile, pending: new Map() };
  api = lumilex(lumilexUrl, () => tokens.accessToken());
  secrets = existsSync(secretFile) ? [readFileSync(secretFile, 'utf8').trim()] : [];
}
const chatUrl = need('CHAT_API_URL').replace('{token}', encodeURIComponent(need('CHAT_TOKEN')));
// The filled-in URL carries the bot token, so neither it nor an error that
// quotes it (a fetch to a malformed URL does) is ever printed.
try {
  new URL(chatUrl);
} catch {
  throw new Error('CHAT_API_URL is not a valid URL once {token} is filled in');
}
const chatId = need('CHAT_ID');
const port = Number(process.env.PORT ?? 8787);

const MAX_BODY = 256 * 1024;
const handled = new Deduper();
const inFlight = new Set<string>();

function readBody(req: IncomingMessage): Promise<string | null> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        resolve(null);
        req.destroy();
      } else {
        chunks.push(chunk);
      }
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

/** A chat failure, described without anything from the request to `chatUrl`. */
class ChatError extends Error {}

async function postLine(text: string): Promise<void> {
  let res: Response;
  try {
    res = await fetch(chatUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text }),
      signal: AbortSignal.timeout(4_000),
    });
  } catch {
    throw new ChatError('chat unreachable');
  }
  if (!res.ok) throw new ChatError(`chat answered ${res.status}`);
}

async function lineFor(event: Envelope): Promise<string> {
  if (event.type === 'deliverable.filed') {
    return filedLine(await api.get<Deliverable>(`/deliverables/${encodeURIComponent(event.data.id)}`));
  }
  const type = event.type === 'hearing.scheduled' ? 'hearing.scheduled' : 'hearing.rescheduled';
  const today = new Date();
  // The calendar is read a window at a time, at most 31 days: the month ahead
  // first, then the month just past, for a hearing recorded after the fact or
  // moved to an earlier day.
  const find = async (from: number, to: number) => {
    const window = await api.get<{ data: CalendarItem[] }>('/calendar-items', { from: manilaDay(today, from), to: manilaDay(today, to) });
    return window.data.find((i) => i.kind === 'hearing' && i.id === event.data.id) ?? null;
  };
  const item = (await find(0, 31)) ?? (await find(-31, -1));
  if (item || !event.data.matter_id) return hearingLine(type, item, null);
  const matter = await api.get<{ name: string }>(`/matters/${encodeURIComponent(event.data.matter_id)}`).catch(() => null);
  return hearingLine(type, null, matter?.name ?? null);
}

function reply(res: ServerResponse, status: number): void {
  res.writeHead(status, { 'Content-Type': 'text/plain' }).end();
}

async function onWebhook(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const body = await readBody(req);
  if (body === null) return reply(res, 413);
  const header = (name: string) => {
    const v = req.headers[name];
    return typeof v === 'string' ? v : null;
  };
  const id = header('webhook-id');
  const verdict = verifyDelivery({ id, timestamp: header('webhook-timestamp'), signature: header('webhook-signature') }, body, secrets);
  if (!verdict.ok || !id) return reply(res, 401);
  if (handled.has(id)) return reply(res, 200);
  // A retry while the first attempt is still running: come back later.
  if (inFlight.has(id)) return reply(res, 409);

  const event = JSON.parse(body) as Envelope;
  if (!isHandled(event.type)) {
    handled.add(id);
    return reply(res, 204);
  }
  inFlight.add(id);
  try {
    await postLine(await lineFor(event));
    handled.add(id);
    console.log(`posted ${event.type} for delivery ${id}`);
    reply(res, 200);
  } catch (err) {
    const why =
      err instanceof LumilexError
        ? `Lumilex ${err.status} ${err.code} (request ${err.requestId})`
        : err instanceof ChatError
          ? err.message
          : 'Lumilex unreachable or answered something unreadable';
    if (err instanceof LumilexError && err.status === 404) {
      // Gone since the event, or no longer within the app's access: nothing to say.
      handled.add(id);
      return reply(res, 204);
    }
    console.error(`could not handle ${event.type} for delivery ${id}: ${why}`);
    reply(res, 503);
  } finally {
    inFlight.delete(id);
  }
}

function redirect(res: ServerResponse, to: string): void {
  res.writeHead(302, { Location: to, 'Cache-Control': 'no-store' }).end();
}

/** Installed: register the one endpoint it receives events on, and keep its secret. */
async function registerEndpoint(c: Connected): Promise<void> {
  const made = await api.post<{ secret: string }>('/webhook-endpoints', { url: `${c.publicUrl}/webhooks`, events: EVENTS });
  writeFileSync(c.secretFile, made.secret, { mode: 0o600 });
  secrets = [made.secret];
}

async function onConnected(req: IncomingMessage, res: ServerResponse, c: Connected): Promise<boolean> {
  const url = new URL(req.url ?? '/', c.publicUrl);
  if (req.method === 'GET' && url.pathname === '/lumilex.json') {
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(JSON.stringify(c.manifest));
    return true;
  }
  if (req.method === 'GET' && url.pathname === '/connect') {
    const started = startAuthorization({
      discovery: c.discovery, manifestUrl: `${c.publicUrl}/lumilex.json`, clientId: c.clientId,
      redirectUri: `${c.publicUrl}/oauth/callback`, scopes: SCOPES, grant: 'install',
    });
    c.pending.set(started.pending.state, started.pending);
    redirect(res, started.url);
    return true;
  }
  if (req.method === 'GET' && url.pathname === '/oauth/callback') {
    const state = url.searchParams.get('state') ?? '';
    const pending = c.pending.get(state);
    // Each state answers once, whatever the answer.
    c.pending.delete(state);
    const checked = checkCallback(url.searchParams, pending, c.discovery.issuer);
    if (!checked.ok) {
      console.error(`authorization not completed: ${checked.reason}`);
      reply(res, 400);
      return true;
    }
    c.tokens.set(await exchangeCode({
      discovery: c.discovery, clientId: c.clientId, key: c.key, code: checked.code,
      verifier: pending!.verifier, redirectUri: `${c.publicUrl}/oauth/callback`,
    }));
    await registerEndpoint(c);
    console.log('installed: connected, endpoint registered');
    res.writeHead(200, { 'Content-Type': 'text/plain' }).end('Connected. You can close this page.');
    return true;
  }
  return false;
}

createServer((req, res) => {
  if (req.method === 'POST' && req.url === '/webhooks') {
    onWebhook(req, res).catch(() => reply(res, 500));
    return;
  }
  if (connected) {
    onConnected(req, res, connected)
      .then((done) => { if (!done) reply(res, 404); })
      .catch(() => reply(res, 500));
    return;
  }
  reply(res, 404);
}).listen(port, () => console.log(`notifier listening on :${port}${connected ? ` as ${connected.clientId}` : ''}`));
