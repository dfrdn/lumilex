import { describe, expect, it } from 'vitest';
import { generateKeyPairSync } from 'node:crypto';
import { readFileSync } from 'node:fs';
import {
  appIdMatchesHost, connectedConsentDocument, connectedManifestSchema, manifestHost, parseConnectedManifest,
  pngSize, reverseHost, type ConnectedManifest,
} from './connected-manifest';
import { diffConsent } from './consent';
import { verifyCompactJws } from './jws';
import { clientAssertion, generateSigningKey, publishedManifest } from '../../examples/notifier/src/connect';

function png(width: number, height: number): string {
  const b = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
  b.writeUInt32BE(13, 8);
  b.write('IHDR', 12, 'ascii');
  b.writeUInt32BE(width, 16);
  b.writeUInt32BE(height, 20);
  return b.toString('base64');
}

const x = (generateKeyPairSync('ed25519').publicKey.export({ format: 'jwk' }) as { x: string }).x;
const URL_ = 'https://notifier.example.com/lumilex.json';

function manifest(over: Partial<Record<keyof ConnectedManifest, unknown>> = {}): Record<string, unknown> {
  return {
    manifestVersion: 1,
    id: 'com.example.notifier.hearing-notifier',
    version: '1.0.0',
    name: 'Hearing notifier',
    publisher: { name: 'Example', url: 'https://example.com', email: 'help@example.com' },
    description: 'Posts hearings to chat.',
    homepage: 'https://example.com',
    privacyPolicy: 'https://example.com/privacy',
    support: 'https://example.com/support',
    icon: { png_base64: png(64, 64) },
    redirectUris: ['https://notifier.example.com/oauth/callback'],
    jwks: { keys: [{ kty: 'OKP', crv: 'Ed25519', x, kid: 'k1' }] },
    principal: 'service',
    serviceRole: 'lawyer',
    scopes: [{ scope: 'calendar:read', why: 'To name the hearing.' }, { scope: 'webhooks:manage', why: 'To register its endpoint.' }],
    disclosures: [{ id: 'team-chat', to: 'Your chat', what: 'One line per hearing.', purpose: 'Visibility.', retention: 'As your chat keeps it.', location: 'Wherever your chat is' }],
    webhookHosts: ['notifier.example.com'],
    events: ['hearing.scheduled'],
    ...over,
  };
}

const problems = (m: unknown, url = URL_, instanceHosts: string[] = []) => {
  const r = parseConnectedManifest(m, { manifestUrl: url, instanceHosts });
  return r.ok ? [] : r.problems.map((p) => `${p.pointer} ${p.detail}`);
};

describe('a connected app manifest', () => {
  it('accepts a well-formed manifest on its own host', () => {
    expect(problems(manifest())).toEqual([]);
  });

  it('accepts the example notifier’s manifest, against its own host', () => {
    const raw = JSON.parse(readFileSync('examples/notifier/manifest.json', 'utf8'));
    expect(problems(raw, 'https://notifier.example.com/manifest.json')).toEqual([]);
  });

  it('accepts the manifest the notifier serves on its own host, and the assertions it signs', () => {
    const raw = JSON.parse(readFileSync('examples/notifier/manifest.json', 'utf8'));
    const { key } = generateSigningKey('notifier-test');
    const served = publishedManifest(raw, 'https://quiet-river.example.net', key.publicJwk);
    expect(problems(served, 'https://quiet-river.example.net/lumilex.json')).toEqual([]);
    const aud = 'https://lumilex.example.org/api/oauth/token';
    const jws = clientAssertion(served.id as string, aud, key);
    expect(verifyCompactJws(jws, { keys: [key.publicJwk] }, { aud, iss: served.id as string, sub: served.id as string })).toMatchObject({ ok: true });
  });

  it('ties the id to the manifest host, reversed, plus one name', () => {
    expect(reverseHost('notifier.example.com')).toBe('com.example.notifier');
    expect(appIdMatchesHost('com.example.notifier.x', 'notifier.example.com')).toBe(true);
    expect(appIdMatchesHost('com.example.notifier.x.y', 'notifier.example.com')).toBe(false);
    expect(appIdMatchesHost('com.example.x', 'notifier.example.com')).toBe(false);
    expect(problems(manifest({ id: 'com.other.notifier.x' })).join()).toMatch(/\/id/);
    expect(problems(manifest({ id: 'co.lumilex.notifier.x' }), 'https://notifier.lumilex.co/m.json').join()).toMatch(/reserved/);
  });

  it('refuses a manifest not on https on a host name', () => {
    expect(manifestHost('http://notifier.example.com/m.json')).toBeNull();
    expect(manifestHost('https://10.0.0.1/m.json')).toBeNull();
    expect(manifestHost('https://notifier.example.com:8443/m.json')).toBeNull();
    expect(problems(manifest(), 'https://u:p@notifier.example.com/m.json').length).toBeGreaterThan(0);
  });

  it('holds redirects to exact https addresses on the manifest host, never this instance', () => {
    expect(problems(manifest({ redirectUris: ['https://evil.example.org/cb'] })).join()).toMatch(/redirectUris\/0/);
    expect(problems(manifest({ redirectUris: ['https://notifier.example.com/cb#x'] })).join()).toMatch(/fragment/);
    expect(problems(manifest({ redirectUris: ['https://*.notifier.example.com/cb'] })).length).toBeGreaterThan(0);
    expect(problems(manifest({ redirectUris: ['https://1.2.3.4/cb'] })).length).toBeGreaterThan(0);
    expect(problems(manifest({ redirectUris: ['https://notifier.example.com:444/cb'] })).length).toBeGreaterThan(0);
    expect(problems(manifest({ redirectUris: ['http://notifier.example.com/cb'] })).length).toBeGreaterThan(0);
    expect(problems(manifest({ redirectUris: ['https://cb.notifier.example.com/x'] }))).toEqual([]);
    expect(problems(manifest(), URL_, ['notifier.example.com']).length).toBeGreaterThan(0);
  });

  it('holds webhook hosts to the manifest host, and events to the scopes', () => {
    expect(problems(manifest({ webhookHosts: ['hooks.other.com'] })).join()).toMatch(/webhookHosts\/0/);
    expect(problems(manifest({ events: ['invoice.sent'] })).join()).toMatch(/invoices:read/);
    expect(problems(manifest({ events: ['nope.thing'] })).join()).toMatch(/not an event/);
  });

  it('never grants settings, audit or expenses, nor suggestions before agents exist', () => {
    expect(problems(manifest({ scopes: [{ scope: 'settings:read', why: 'x' }] })).join()).toMatch(/never granted/);
    expect(problems(manifest({ scopes: [{ scope: 'proposals:write', why: 'x' }], events: [], webhookHosts: [] })).join()).toMatch(/agents/);
  });

  it('asks an app that reads to say where what it reads goes', () => {
    expect(problems(manifest({ disclosures: [] })).join()).toMatch(/disclosure/);
  });

  it('names an access level exactly when the app has an account of its own', () => {
    expect(problems(manifest({ serviceRole: undefined })).join()).toMatch(/serviceRole/);
    expect(problems(manifest({ serviceRole: 'partner' })).length).toBeGreaterThan(0);
    expect(problems(manifest({ principal: 'delegate', events: [], webhookHosts: [], scopes: [{ scope: 'calendar:read', why: 'x' }] })).join()).toMatch(/serviceRole/);
    expect(problems(manifest({ principal: 'delegate', serviceRole: undefined })).join()).toMatch(/both/);
  });

  it('refuses a private key, an unknown field and a key twice', () => {
    expect(problems(manifest({ jwks: { keys: [{ kty: 'OKP', crv: 'Ed25519', x, kid: 'k1', d: x }] } })).length).toBeGreaterThan(0);
    expect(problems({ ...manifest(), extra: true }).length).toBeGreaterThan(0);
    expect(problems(manifest({ jwks: { keys: [{ kty: 'OKP', crv: 'Ed25519', x, kid: 'k1' }, { kty: 'OKP', crv: 'Ed25519', x, kid: 'k1' }] } })).join()).toMatch(/kid/);
    expect(problems(manifest({ jwks: { keys: [{ kty: 'RSA', n: 'x', e: 'AQAB', kid: 'r' }] } })).length).toBeGreaterThan(0);
  });

  it('takes the icon only as an embedded square PNG of 64 to 256 pixels', () => {
    expect(pngSize(Buffer.from(png(100, 100), 'base64'))).toEqual({ width: 100, height: 100 });
    expect(problems(manifest({ icon: { png_base64: png(64, 80) } })).join()).toMatch(/square/);
    expect(problems(manifest({ icon: { png_base64: png(32, 32) } })).join()).toMatch(/64 to 256/);
    expect(problems(manifest({ icon: { png_base64: Buffer.from('<svg/>').toString('base64') } })).join()).toMatch(/Not a PNG/);
    expect(problems(manifest({ icon: { url: 'https://example.com/i.png' } })).length).toBeGreaterThan(0);
  });
});

describe('the consent a manifest becomes', () => {
  const parse = (m: Record<string, unknown>) => connectedManifestSchema.parse(m);
  const doc = (m: Record<string, unknown>) => connectedConsentDocument(parse(m), 'notifier.example.com');

  it('names the host and that nobody reviewed it, and each scope with its reason', () => {
    const d = doc(manifest());
    expect(d.apps[0].publisher).toBe('notifier.example.com · Not reviewed');
    expect(d.scopeWhy?.['calendar:read']).toBe('To name the hearing.');
    expect(d.access).toBe('lawyer');
  });

  it('reads a new scope, host, event, recipient or access level as reaching further', () => {
    const base = doc(manifest());
    expect(diffConsent(base, doc(manifest())).widens).toBe(false);
    expect(diffConsent(base, doc(manifest({ scopes: [...(manifest().scopes as object[]), { scope: 'matters:read', why: 'x' }] }))).widens).toBe(true);
    expect(diffConsent(base, doc(manifest({ redirectUris: ['https://notifier.example.com/oauth/callback', 'https://notifier.example.com/b'] }))).widens).toBe(true);
    expect(diffConsent(base, doc(manifest({ serviceRole: 'admin' }))).widens).toBe(true);
    expect(diffConsent(base, doc(manifest({ principal: 'both' }))).widens).toBe(true);
    expect(diffConsent(base, doc(manifest({ events: ['hearing.scheduled', 'hearing.rescheduled'] }))).widens).toBe(true);
    const narrower = diffConsent(base, doc(manifest({ scopes: [{ scope: 'calendar:read', why: 'x' }, { scope: 'webhooks:manage', why: 'y' }], events: [] })));
    expect(narrower.widens).toBe(false);
    expect(narrower.removedEvents).toEqual(['hearing.scheduled']);
  });

  it('does not change for new keys or a new version', () => {
    const y = (generateKeyPairSync('ed25519').publicKey.export({ format: 'jwk' }) as { x: string }).x;
    const rotated = doc(manifest({ version: '1.1.0', jwks: { keys: [{ kty: 'OKP', crv: 'Ed25519', x: y, kid: 'k2' }] } }));
    expect(JSON.stringify(rotated)).toBe(JSON.stringify(doc(manifest())));
  });
});

describe('panels and actions in a manifest', () => {
  const withPanels = (over: Record<string, unknown> = {}) => manifest({
    scopes: [{ scope: 'matters:read', why: 'To show the matter.' }, { scope: 'calendar:read', why: 'x' }, { scope: 'webhooks:manage', why: 'y' }],
    panels: [{ id: 'hearings', location: 'matter', title: 'Hearings', url: 'https://panels.notifier.example.com/matter', height: 300 }],
    actions: [{ id: 'post', location: 'matter', label: 'Post to chat', url: 'https://notifier.example.com/act' }],
    ...over,
  });
  const doc = (m: Record<string, unknown>) => connectedConsentDocument(connectedManifestSchema.parse(m), 'notifier.example.com');

  it('accepts placements on the manifest host or under it, with the read scope of where they sit', () => {
    expect(problems(withPanels())).toEqual([]);
  });

  it('refuses a placement whose read scope the app does not ask for', () => {
    const p = problems(withPanels({ panels: [{ id: 'c', location: 'client', title: 'Client', url: 'https://notifier.example.com/c', height: 200 }] }));
    expect(p).toContain('/panels/0/location Showing on client needs clients:read.');
  });

  it('refuses a placement off the manifest host, on this instance, or with a fragment', () => {
    expect(problems(withPanels({ panels: [{ id: 'a', location: 'matter', title: 'A', url: 'https://evil.example.org/p', height: 200 }] })).join()).toMatch(/\/panels\/0\/url/);
    expect(problems(withPanels({ actions: [{ id: 'a', location: 'matter', label: 'A', url: 'https://notifier.example.com/a#x' }] })).join()).toMatch(/\/actions\/0\/url No fragment/);
    expect(problems(withPanels(), URL_, ['panels.notifier.example.com']).join()).toMatch(/\/panels\/0\/url/);
  });

  it('holds heights and titles to their bounds, and ids to one each', () => {
    expect(problems(withPanels({ panels: [{ id: 'a', location: 'matter', title: 'A', url: 'https://notifier.example.com/a', height: 80 }] })).join()).toMatch(/\/panels\/0\/height/);
    const twice = { id: 'a', location: 'matter', title: 'A', url: 'https://notifier.example.com/a', height: 200 };
    expect(problems(withPanels({ panels: [twice, twice] })).join()).toMatch(/\/panels\/1\/id Each needs its own id/);
  });

  it('lists where it shows itself and from which hosts, and a new kind of record reaches further', () => {
    const d = doc(withPanels());
    expect(d.placements).toEqual(['action:matter', 'panel:matter']);
    expect(d.hosts.panel).toEqual(['notifier.example.com', 'panels.notifier.example.com']);
    const wider = doc(withPanels({
      scopes: [{ scope: 'matters:read', why: 'x' }, { scope: 'deliverables:read', why: 'x' }, { scope: 'calendar:read', why: 'x' }, { scope: 'webhooks:manage', why: 'y' }],
      panels: [
        { id: 'hearings', location: 'matter', title: 'Hearings', url: 'https://panels.notifier.example.com/matter', height: 300 },
        { id: 'd', location: 'deliverable', title: 'D', url: 'https://panels.notifier.example.com/d', height: 300 },
      ],
    }));
    const diff = diffConsent(d, wider);
    expect(diff.addedPlacements).toEqual(['panel:deliverable']);
    expect(diff.widens).toBe(true);
    const fewer = diffConsent(d, doc(withPanels({ actions: [] })));
    expect(fewer.widens).toBe(false);
    expect(fewer.removedPlacements).toEqual(['action:matter']);
  });

  it('leaves the consent of an app without placements exactly as it was', () => {
    expect('placements' in doc(manifest())).toBe(false);
    expect(doc(manifest()).hosts.panel).toEqual([]);
  });
});

describe('a connected app with agents (RFC 0001, I)', () => {
  const agent = { key: 'docket-watcher', name: 'Docket watcher', description: 'Reads court orders and suggests follow-ups.', proposes: ['task'] };
  const withAgents = (over: Partial<Record<keyof ConnectedManifest, unknown>> = {}) => manifest({
    scopes: [{ scope: 'matters:read', why: 'To know the matter.' }, { scope: 'proposals:write', why: 'To suggest follow-ups.' }],
    events: [], webhookHosts: [], agents: [agent], serviceRole: 'admin', ...over,
  });
  const doc = (m: unknown) => {
    const r = parseConnectedManifest(m, { manifestUrl: URL_ });
    if (!r.ok) throw new Error(JSON.stringify(r.problems));
    return connectedConsentDocument(r.manifest, r.host);
  };

  it('accepts agents that only read and suggest', () => {
    expect(problems(withAgents())).toEqual([]);
  });

  it('refuses agents beside a write scope: an agent app never writes, it asks', () => {
    const p = problems(withAgents({ scopes: [
      { scope: 'matters:read', why: 'x' }, { scope: 'tasks:write', why: 'x' }, { scope: 'proposals:write', why: 'x' },
    ] })).join();
    expect(p).toMatch(/tasks:write: an app with agents may only read, file suggestions and manage its webhooks/);
  });

  it('refuses proposals:write without agents, and agents without proposals:write', () => {
    expect(problems(withAgents({ agents: [] })).join()).toMatch(/only an app that declares agents files suggestions/);
    expect(problems(withAgents({ scopes: [{ scope: 'matters:read', why: 'x' }] })).join()).toMatch(/\/agents An app with agents asks for proposals:write/);
  });

  it('refuses agents on an app that acts only as each person', () => {
    expect(problems(withAgents({ principal: 'delegate', serviceRole: undefined })).join()).toMatch(/\/agents Agents file suggestions as the app’s own account/);
  });

  it('refuses two agents with one key, a kind it cannot suggest, and an extra field', () => {
    expect(problems(withAgents({ agents: [agent, agent] })).join()).toMatch(/\/agents\/1\/key/);
    expect(problems(withAgents({ agents: [{ ...agent, proposes: ['delete_matter'] }] })).join()).toMatch(/\/agents\/0\/proposes/);
    expect(problems(withAgents({ agents: [{ ...agent, autonomy: 'auto' }] })).length).toBeGreaterThan(0);
  });

  it('puts its agents in what a partner approves, and a new agent or a new kind reaches further', () => {
    const d = doc(withAgents());
    expect(d.agents).toEqual(['docket-watcher:task']);
    expect(d.notes.join('\n')).toMatch(/Docket watcher: Reads court orders and suggests follow-ups\. It suggests tasks\./);
    const moreKinds = diffConsent(d, doc(withAgents({ agents: [{ ...agent, proposes: ['task', 'deadline_chain'] }] })));
    expect(moreKinds.widens).toBe(true);
    expect(moreKinds.addedAgents).toEqual(['docket-watcher:deadline_chain']);
    expect(moreKinds.removedAgents).toEqual([]);
    const both = doc(withAgents({ agents: [{ ...agent, proposes: ['task', 'deadline_chain'] }] }));
    const fewerKinds = diffConsent(both, d);
    expect(fewerKinds.widens).toBe(false);
    expect(fewerKinds.addedAgents).toEqual([]);
    expect(fewerKinds.removedAgents).toEqual(['docket-watcher:deadline_chain']);
    const another = diffConsent(d, doc(withAgents({ agents: [agent, { ...agent, key: 'second' }] })));
    expect(another.addedAgents).toEqual(['second:task']);
    expect(another.widens).toBe(true);
    const renamed = diffConsent(d, doc(withAgents({ agents: [{ ...agent, name: 'Order watcher' }] })));
    expect(renamed.widens).toBe(false);
    const none = diffConsent(d, doc(withAgents({ agents: [], scopes: [{ scope: 'matters:read', why: 'x' }] })));
    expect(none.widens).toBe(false);
    expect(none.removedAgents).toEqual(['docket-watcher:task']);
  });

  it('leaves the consent of an app without agents exactly as it was', () => {
    expect('agents' in doc(manifest())).toBe(false);
  });
});
