import { describe, expect, it } from 'vitest';
import { generateKeyPairSync } from 'node:crypto';
import { connectedManifestSchema, type ConnectedManifest } from './connected-manifest';
import { decideManifestRefresh } from './manifest-refresh-rule';

const key = () => (generateKeyPairSync('ed25519').publicKey.export({ format: 'jwk' }) as { x: string }).x;
const X1 = key();
const HOST = 'notifier.example.com';

function png64(): string {
  const b = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
  b.writeUInt32BE(13, 8);
  b.write('IHDR', 12, 'ascii');
  b.writeUInt32BE(64, 16);
  b.writeUInt32BE(64, 20);
  return b.toString('base64');
}

function manifest(over: Partial<Record<keyof ConnectedManifest, unknown>> = {}): ConnectedManifest {
  return connectedManifestSchema.parse({
    manifestVersion: 1,
    id: 'com.example.notifier.hearing-notifier',
    version: '1.0.0',
    name: 'Hearing notifier',
    publisher: { name: 'Example', url: 'https://example.com', email: 'help@example.com' },
    description: 'Posts hearings to chat.',
    homepage: 'https://example.com',
    privacyPolicy: 'https://example.com/privacy',
    support: 'https://example.com/support',
    icon: { png_base64: png64() },
    redirectUris: [`https://${HOST}/oauth/callback`],
    jwks: { keys: [{ kty: 'OKP', crv: 'Ed25519', x: X1, kid: 'k1' }] },
    principal: 'service',
    serviceRole: 'lawyer',
    scopes: [
      { scope: 'calendar:read', why: 'To name the hearing.' },
      { scope: 'tasks:read', why: 'To name the task.' },
      { scope: 'webhooks:manage', why: 'To register its endpoint.' },
    ],
    disclosures: [{ id: 'team-chat', to: 'Your chat', what: 'One line per hearing.', purpose: 'Visibility.', retention: 'As your chat keeps it.', location: 'Wherever your chat is' }],
    webhookHosts: [HOST],
    events: ['hearing.scheduled', 'task.created'],
    ...over,
  });
}

const approved = manifest();
const decide = (fresh: ConnectedManifest, over: { freshSha256?: string; pendingSha256?: string | null } = {}) =>
  decideManifestRefresh({
    approved, approvedSha256: 'a'.repeat(64), pendingSha256: over.pendingSha256 ?? null,
    fresh, freshSha256: over.freshSha256 ?? 'b'.repeat(64), host: HOST,
  });

describe('a connected app’s manifest fetched again', () => {
  it('is unchanged when its digest is the approved one', () => {
    expect(decide(approved, { freshSha256: 'a'.repeat(64) }).kind).toBe('unchanged');
  });

  it('withdraws a waiting widening when the publisher goes back to the approved manifest', () => {
    expect(decide(approved, { freshSha256: 'a'.repeat(64), pendingSha256: 'c'.repeat(64) }).kind).toBe('withdrawn');
  });

  it('waits for re-consent when it asks for a new scope, and keeps waiting on the same one', () => {
    const wider = manifest({ scopes: [...approved.scopes, { scope: 'matters:read', why: 'To name the matter.' }] });
    const first = decide(wider, { freshSha256: 'c'.repeat(64) });
    expect(first.kind).toBe('needs_reconsent');
    expect(first.kind === 'needs_reconsent' && first.diff.addedScopes).toEqual(['matters:read']);
    expect(decide(wider, { freshSha256: 'c'.repeat(64), pendingSha256: 'c'.repeat(64) }).kind).toBe('still_waiting');
    expect(decide(wider, { freshSha256: 'd'.repeat(64), pendingSha256: 'c'.repeat(64) }).kind).toBe('needs_reconsent');
  });

  it('narrows when a scope is removed', () => {
    const d = decide(manifest({ scopes: approved.scopes.filter((s) => s.scope !== 'tasks:read'), events: ['hearing.scheduled'] }));
    expect(d.kind).toBe('narrowed');
    expect(d.kind === 'narrowed' && d.diff.removedScopes).toEqual(['tasks:read']);
  });

  it('narrows when an event is removed', () => {
    const d = decide(manifest({ events: ['hearing.scheduled'] }));
    expect(d.kind).toBe('narrowed');
    expect(d.kind === 'narrowed' && d.diff.removedEvents).toEqual(['task.created']);
  });

  it('takes rotated keys as an update, saying they rotated', () => {
    const rotated = manifest({ jwks: { keys: [{ kty: 'OKP', crv: 'Ed25519', x: key(), kid: 'k2' }] } });
    expect(decide(rotated)).toEqual({ kind: 'updated', keysRotated: true });
  });

  it('takes new wording or a new version as an update with the same keys', () => {
    expect(decide(manifest({ description: 'Posts hearings to your team chat.', version: '1.0.1' }))).toEqual({ kind: 'updated', keysRotated: false });
  });

  it('never takes a changed principal as anything but a widening', () => {
    expect(decide(manifest({ principal: 'both' })).kind).toBe('needs_reconsent');
  });
});

describe('a connected app’s panels and actions fetched again', () => {
  const scopes = [
    { scope: 'matters:read', why: 'To show the matter.' },
    { scope: 'deliverables:read', why: 'To show the deliverable.' },
  ];
  const panel = { id: 'notes', location: 'matter', title: 'Notes', url: `https://${HOST}/panel/matter`, height: 400 };
  const action = { id: 'open', location: 'matter', label: 'Open in Notes', url: `https://${HOST}/open/matter` };
  const placed = manifest({ scopes, webhookHosts: undefined, events: undefined, panels: [panel], actions: [action] });
  const decidePlaced = (fresh: ConnectedManifest) =>
    decideManifestRefresh({ approved: placed, approvedSha256: 'a'.repeat(64), pendingSha256: null, fresh, freshSha256: 'b'.repeat(64), host: HOST });

  it('narrows when a panel or action is removed', () => {
    const d = decidePlaced(manifest({ scopes, webhookHosts: undefined, events: undefined, panels: [panel] }));
    expect(d.kind).toBe('narrowed');
    expect(d.kind === 'narrowed' && d.diff.removedPlacements).toEqual(['action:matter']);
  });

  it('waits for re-consent when a panel is added on a new kind of record', () => {
    const more = { id: 'deliverable-notes', location: 'deliverable', title: 'Notes', url: `https://${HOST}/panel/deliverable`, height: 400 };
    const d = decidePlaced(manifest({ scopes, webhookHosts: undefined, events: undefined, panels: [panel, more], actions: [action] }));
    expect(d.kind).toBe('needs_reconsent');
    expect(d.kind === 'needs_reconsent' && d.diff.addedPlacements).toEqual(['panel:deliverable']);
  });
});

describe('a refreshed manifest’s agents', () => {
  const scopes = [
    { scope: 'matters:read', why: 'To read the matter.' },
    { scope: 'proposals:write', why: 'To file suggestions.' },
  ];
  const watcher = { key: 'docket-watcher', name: 'Docket watcher', description: 'Reads court orders.', proposes: ['task'] };
  const quiet = { key: 'quiet', name: 'Quiet agent', description: 'Suggests little.', proposes: ['task'] };
  const withAgents = (agents: unknown[]) => manifest({ scopes, webhookHosts: undefined, events: undefined, agents });
  const decideAgents = (fresh: ConnectedManifest, from = withAgents([watcher, quiet])) =>
    decideManifestRefresh({ approved: from, approvedSha256: 'a'.repeat(64), pendingSha256: null, fresh, freshSha256: 'b'.repeat(64), host: HOST });

  it('waits for re-consent when an agent is added', () => {
    const d = decideAgents(withAgents([watcher, quiet, { ...quiet, key: 'third' }]));
    expect(d.kind).toBe('needs_reconsent');
    expect(d.kind === 'needs_reconsent' && d.diff.addedAgents).toEqual(['third:task']);
  });

  it('waits for re-consent when an agent suggests a new kind', () => {
    const d = decideAgents(withAgents([{ ...watcher, proposes: ['task', 'deadline_chain'] }, quiet]));
    expect(d.kind).toBe('needs_reconsent');
    expect(d.kind === 'needs_reconsent' && d.diff.addedAgents).toEqual(['docket-watcher:deadline_chain']);
  });

  it('narrows when an agent is removed', () => {
    const d = decideAgents(withAgents([watcher]));
    expect(d.kind).toBe('narrowed');
    expect(d.kind === 'narrowed' && d.diff.removedAgents).toEqual(['quiet:task']);
  });

  it('narrows when an agent drops a kind it suggested', () => {
    const d = decideAgents(withAgents([watcher, quiet]), withAgents([{ ...watcher, proposes: ['task', 'deadline_chain'] }, quiet]));
    expect(d.kind).toBe('narrowed');
    expect(d.kind === 'narrowed' && d.diff.removedAgents).toEqual(['docket-watcher:deadline_chain']);
  });
});
