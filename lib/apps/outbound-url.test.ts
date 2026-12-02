import { afterEach, describe, expect, it, vi } from 'vitest';
import * as http from 'node:http';
import type * as https from 'node:https';
import type { AddressInfo } from 'node:net';
import { checkOutboundUrl, isPublicAddress, probeFixtureTransport, safeFetch } from './outbound-url';

const HOSTS = ['hooks.example.com', 'acme.co'];

describe('checkOutboundUrl', () => {
  it('accepts an https URL on a consented host or a subdomain of one', () => {
    expect(checkOutboundUrl('https://hooks.example.com/lumilex', HOSTS)).toEqual({ ok: true, url: 'https://hooks.example.com/lumilex', host: 'hooks.example.com' });
    expect(checkOutboundUrl('https://in.acme.co/x?y=1', HOSTS)).toMatchObject({ ok: true, host: 'in.acme.co' });
    expect(checkOutboundUrl('https://HOOKS.example.com/a#frag', HOSTS)).toMatchObject({ ok: true, url: 'https://hooks.example.com/a' });
  });

  it.each([
    ['http://hooks.example.com/', 'plain http'],
    ['https://u:p@hooks.example.com/', 'userinfo'],
    ['https://hooks.example.com:8443/', 'another port'],
    ['https://hooks.example.com:443/', 'an explicit port'],
    ['https://169.254.169.254/', 'an IPv4 literal'],
    ['https://10.0.0.1/', 'a private IPv4 literal'],
    ['https://[::1]/', 'an IPv6 literal'],
    ['https://example.com/', 'a host outside the consent'],
    ['https://evilacme.co/', 'a suffix that is not a subdomain'],
    ['https://localhost/', 'localhost'],
    ['https://box.internal/', 'a special-use name'],
    ['not a url', 'not a URL'],
    [`https://hooks.example.com/${'a'.repeat(2001)}`, 'too long'],
  ])('refuses %s (%s)', (url) => {
    expect(checkOutboundUrl(url, [...HOSTS, 'localhost', 'box.internal', '169.254.169.254', '10.0.0.1']).ok).toBe(false);
  });

  it('refuses the instance’s own address and a firm’s, even when consented', () => {
    expect(checkOutboundUrl('https://app.lumilex.example.org/x', ['lumilex.example.org'], { instanceHosts: ['app.lumilex.example.org:3000'] }).ok).toBe(false);
  });
});

describe('isPublicAddress', () => {
  it.each([
    '0.0.0.0', '10.1.2.3', '100.64.0.1', '127.0.0.1', '169.254.169.254', '172.16.0.1', '172.31.255.255', '192.0.0.8',
    '192.168.1.1', '198.18.0.1', '224.0.0.1', '240.0.0.1', '255.255.255.255',
    '::', '::1', 'fc00::1', 'fdab::1', 'fe80::1', 'fe80::1%en0', '::ffff:127.0.0.1', '::ffff:8.8.8.8', '::ffff:7f00:1',
    '64:ff9b::a00:1', '2002:0a00:0001::1', '2002:c0a8:0101::', 'ff02::1', '::127.0.0.1', 'garbage', '1.2.3', '999.1.1.1',
  ])('refuses %s', (ip) => {
    expect(isPublicAddress(ip)).toBe(false);
  });

  it.each(['8.8.8.8', '1.1.1.1', '172.32.0.1', '100.128.0.1', '2606:4700:4700::1111', '2002:0808:0808::1', '2a00:1450:4001:80b::200e'])(
    'accepts %s',
    (ip) => {
      expect(isPublicAddress(ip)).toBe(true);
    },
  );
});

describe('safeFetch', () => {
  it('refuses a URL the check refuses, before resolving anything', async () => {
    let asked = false;
    const r = await safeFetch('http://hooks.example.com/', {}, { allowedHosts: HOSTS, resolver: async () => { asked = true; return []; } });
    expect(r).toMatchObject({ ok: false, kind: 'refused_url' });
    expect(asked).toBe(false);
  });

  it('never connects to a name that resolves to a private address', async () => {
    const r = await safeFetch('https://hooks.example.com/', { body: '{}' }, {
      allowedHosts: HOSTS,
      resolver: async () => [{ address: '127.0.0.1', family: 4 }],
    });
    expect(r).toMatchObject({ ok: false, kind: 'blocked_target' });
  });

  it('refuses when any one of the addresses is private', async () => {
    const r = await safeFetch('https://hooks.example.com/', {}, {
      allowedHosts: HOSTS,
      resolver: async () => [{ address: '8.8.8.8', family: 4 }, { address: '169.254.169.254', family: 4 }],
    });
    expect(r).toMatchObject({ ok: false, kind: 'blocked_target' });
  });

  it('reports a name that does not resolve as a network failure, not a block', async () => {
    const r = await safeFetch('https://hooks.example.com/', {}, {
      allowedHosts: HOSTS,
      resolver: async () => { throw new Error('ENOTFOUND'); },
    });
    expect(r).toMatchObject({ ok: false, kind: 'network' });
  });

  describe('against a local receiver', () => {
    let server: http.Server | null = null;
    afterEach(async () => {
      if (server) await new Promise<void>((r) => server!.close(() => r()));
      server = null;
    });

    // The vetted address is a public one, so the checks pass; the request is
    // then opened against a plain-http server on this machine, standing in for
    // the receiver, which is what the test-only `request` option is for.
    async function receiver(handler: http.RequestListener): Promise<{ hits: () => number; request: typeof https.request }> {
      let hits = 0;
      server = http.createServer((req, res) => { hits++; handler(req, res); });
      server.on('connection', (socket) => socket.unref());
      await new Promise<void>((r) => server!.listen(0, '127.0.0.1', () => r()));
      const { port } = server.address() as AddressInfo;
      const request = ((options: https.RequestOptions, cb?: (res: http.IncomingMessage) => void) =>
        http.request({ host: '127.0.0.1', port, path: options.path, method: options.method, headers: options.headers, timeout: options.timeout }, cb)
      ) as unknown as typeof https.request;
      return { hits: () => hits, request };
    }
    const vetted = { allowedHosts: HOSTS, resolver: async () => [{ address: '93.184.216.34', family: 4 }] };

    it('does not follow a redirect: the 302 is the answer, and one request is made', async () => {
      const r0 = await receiver((_req, res) => { res.writeHead(302, { Location: 'http://169.254.169.254/latest/meta-data' }); res.end(); });
      const r = await safeFetch('https://hooks.example.com/in', { body: '{}' }, { ...vetted, request: r0.request });
      expect(r).toMatchObject({ ok: true, status: 302 });
      expect(r0.hits()).toBe(1);
    });

    it('holds the whole request to its deadline, however steadily the receiver drips', async () => {
      const r0 = await receiver((_req, res) => {
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        const drip = setInterval(() => { if (!res.destroyed) res.write('.'); }, 50);
        res.on('close', () => clearInterval(drip));
      });
      const started = Date.now();
      const r = await safeFetch('https://hooks.example.com/in', { body: '{}' }, { ...vetted, request: r0.request, timeoutMs: 400 });
      const took = Date.now() - started;
      expect(r).toMatchObject({ ok: false, kind: 'timeout' });
      expect(took).toBeGreaterThanOrEqual(350);
      expect(took).toBeLessThan(2000);
    });

    it('a 2xx with a body past the cap is still a 2xx', async () => {
      const r0 = await receiver((_req, res) => { res.writeHead(200, { 'Content-Type': 'text/html' }); res.end('x'.repeat(100 * 1024)); });
      const r = await safeFetch('https://hooks.example.com/in', { body: '{}' }, { ...vetted, request: r0.request, maxBytes: 64 * 1024 });
      expect(r).toMatchObject({ ok: true, status: 200 });
    });

    it('sends the body and its headers, with no cookie', async () => {
      let seen: { body: string; headers: http.IncomingHttpHeaders } | null = null;
      const r0 = await receiver((req, res) => {
        let body = '';
        req.on('data', (c) => { body += c; });
        req.on('end', () => { seen = { body, headers: req.headers }; res.writeHead(204); res.end(); });
      });
      const r = await safeFetch('https://hooks.example.com/in', { body: '{"a":1}', headers: { 'webhook-id': 'msg_x' } }, { ...vetted, request: r0.request });
      expect(r).toMatchObject({ ok: true, status: 204 });
      expect(seen).toMatchObject({ body: '{"a":1}', headers: { 'webhook-id': 'msg_x', 'user-agent': 'Lumilex-Webhooks/1' } });
      expect(seen!.headers.cookie).toBeUndefined();
    });

    it('keeps the body and its type when asked to', async () => {
      const r0 = await receiver((_req, res) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end('{"ok":true}'); });
      const r = await safeFetch('https://hooks.example.com/in', { method: 'GET' }, { ...vetted, request: r0.request, readBody: true });
      expect(r).toMatchObject({ ok: true, status: 200, contentType: 'application/json' });
      expect(r.ok && r.body?.toString('utf8')).toBe('{"ok":true}');
    });

    it('keeps a body of exactly the cap, and refuses one byte more as too large', async () => {
      const exact = await receiver((_req, res) => { res.writeHead(200); res.end('x'.repeat(1024)); });
      const fits = await safeFetch('https://hooks.example.com/in', { method: 'GET' }, { ...vetted, request: exact.request, readBody: true, maxBytes: 1024 });
      expect(fits).toMatchObject({ ok: true, status: 200 });
      expect(fits.ok && fits.body?.length).toBe(1024);
      await new Promise<void>((r) => server!.close(() => r()));
      const over = await receiver((_req, res) => { res.writeHead(200); res.end('x'.repeat(1025)); });
      const r = await safeFetch('https://hooks.example.com/in', { method: 'GET' }, { ...vetted, request: over.request, readBody: true, maxBytes: 1024 });
      expect(r).toMatchObject({ ok: false, kind: 'too_large' });
    });
  });
});

describe('probeFixtureTransport', () => {
  afterEach(() => vi.unstubAllEnvs());
  const HOST = 'notifier.apps.localtest.me';

  it('reaches the fixture for a fixture host, on a dev server given a loopback http origin', () => {
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv('PROBE_MANIFEST_ORIGIN', 'http://127.0.0.1:54390');
    expect(probeFixtureTransport(HOST)).not.toBeNull();
  });

  it.each([
    ['a production build', { NODE_ENV: 'production', PROBE_MANIFEST_ORIGIN: 'http://127.0.0.1:54390' }, HOST],
    ['no origin set', { NODE_ENV: 'development', PROBE_MANIFEST_ORIGIN: '' }, HOST],
    ['an https origin', { NODE_ENV: 'development', PROBE_MANIFEST_ORIGIN: 'https://127.0.0.1:54390' }, HOST],
    ['an origin off this machine', { NODE_ENV: 'development', PROBE_MANIFEST_ORIGIN: 'http://10.0.0.1:1' }, HOST],
    ['a host that only starts like a fixture host', { NODE_ENV: 'development', PROBE_MANIFEST_ORIGIN: 'http://127.0.0.1:54390' }, 'apps.localtest.me.evil.com'],
    ['a localtest.me host outside the fixture suffix', { NODE_ENV: 'development', PROBE_MANIFEST_ORIGIN: 'http://127.0.0.1:54390' }, 'private.localtest.me'],
    ['the bare suffix', { NODE_ENV: 'development', PROBE_MANIFEST_ORIGIN: 'http://127.0.0.1:54390' }, 'apps.localtest.me'],
  ])('is off for %s', (_why, env, host) => {
    for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
    expect(probeFixtureTransport(host)).toBeNull();
  });
});
