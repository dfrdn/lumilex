import { describe, expect, it } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import { DELIVERABLE_STATUS } from '@/lib/deliverable-status';
import { SCOPES } from '@/lib/apps/scopes';
import {
  DIRECTED_EVENT_NAMES, EVENT_CATALOG, EVENT_TYPE_NAMES, EVENT_TYPES, buildEnvelope, eventEnvelopeSchema, isDirectedEvent, isRecordlessEvent,
  type EventRow,
} from './catalog';

const TRIGGERS = fs.readFileSync(
  path.resolve(__dirname, '../../supabase/migrations/20261202_app_event_triggers.sql'),
  'utf8',
);

/** Every emit_app_event(new.firm_id, '<type>', '<object>', …) in the trigger migration. */
function emitted(): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of TRIGGERS.matchAll(/emit_app_event\(\s*new\.firm_id,\s*'([a-z_.]+)',\s*'([a-z_]+)'/g)) {
    out.set(m[1], m[2]);
  }
  return out;
}

describe('the event catalog', () => {
  it('equals what the triggers emit, both ways, with the same record kind', () => {
    const fromSql = emitted();
    expect([...fromSql.keys()].sort()).toEqual([...EVENT_TYPE_NAMES].sort());
    for (const [type, object] of fromSql) {
      expect(EVENT_CATALOG[type as keyof typeof EVENT_CATALOG].object, type).toBe(object);
    }
  });

  it('names a real read scope for every event', () => {
    for (const t of EVENT_TYPE_NAMES) {
      expect(SCOPES).toContain(EVENT_TYPES[t]);
      expect(EVENT_TYPES[t]).toMatch(/:read$/);
    }
  });

  it('is what docs/developers/events.md lists, row for row', () => {
    const doc = fs.readFileSync(path.resolve(__dirname, '../../docs/developers/events.md'), 'utf8');
    const rows = [...doc.matchAll(/^\| `([a-z_]+\.[a-z_]+)` \| [^|]+ \| `([a-z_]+)` \| `([a-z]+:[a-z]+)` \|/gm)].map((m) => [m[1], m[2], m[3]]);
    expect(rows).toEqual(EVENT_TYPE_NAMES.map((t) => [t, EVENT_CATALOG[t].object, EVENT_CATALOG[t].scope]));
  });

  it('names only fields the triggers actually put in `changed`', () => {
    for (const t of EVENT_TYPE_NAMES) {
      for (const field of EVENT_CATALOG[t].changed) expect(TRIGGERS, `${t} ${field}`).toContain(`'${field}'`);
    }
  });
});

describe('buildEnvelope', () => {
  const row: EventRow = {
    event_id: '0b6a3c4e-1f7d-4a4f-9a7e-2d7c5f1e9a10',
    type: 'deliverable.status_changed',
    resource_type: 'deliverable',
    resource_id: 'deliverable-123',
    matter_id: 'matter-9',
    parent_id: null,
    changed: { status: { from: DELIVERABLE_STATUS.DRAFTING, to: DELIVERABLE_STATUS.UNDER_REVIEW }, name: { to: 'a secret title' } },
    actor_type: 'human',
    occurred_at: '2026-12-02T01:02:03Z',
  };

  it('is a valid envelope with the event id and the installation', () => {
    const env = buildEnvelope(row, 'inst-1');
    expect(eventEnvelopeSchema.parse(env)).toEqual(env);
    expect(env.id).toBe(`evt_${row.event_id}`);
    expect(env.installation.id).toBe('inst-1');
    expect(env.data.changed.status).toEqual({ from: DELIVERABLE_STATUS.DRAFTING, to: DELIVERABLE_STATUS.UNDER_REVIEW });
  });

  it('drops a field the catalog does not list, and never names a person', () => {
    const env = buildEnvelope(row, 'inst-1');
    expect(env.data.changed).not.toHaveProperty('name');
    expect(JSON.stringify(env)).not.toContain('a secret title');
    expect(Object.keys(env.actor)).toEqual(['type']);
  });

  it('names a payment’s invoice as its parent', () => {
    const env = buildEnvelope({ ...row, type: 'payment.recorded', resource_type: 'payment', resource_id: '7', parent_id: '42', changed: {} }, 'i');
    expect(env.data.parent).toEqual({ object: 'invoice', id: '42' });
  });

  it('turns an unknown actor into the system', () => {
    expect(buildEnvelope({ ...row, actor_type: 'someone' }, 'i').actor.type).toBe('system');
  });
});

describe('directed events', () => {
  const decided: EventRow = {
    event_id: '5d2e8f1a-3b4c-4d5e-8f6a-7b8c9d0e1f2a',
    type: 'proposal.decided',
    resource_type: 'proposal',
    resource_id: '1842',
    matter_id: 'matter-9',
    parent_id: null,
    changed: { status: { from: 'pending', to: 'confirmed' }, decided_by: { to: 'person-secret' } },
    actor_type: 'human',
    occurred_at: '2026-12-06T01:02:03Z',
  };

  it('builds a valid proposal.decided envelope that carries the status change', () => {
    const env = buildEnvelope(decided, 'inst-1');
    expect(eventEnvelopeSchema.parse(env)).toEqual(env);
    expect(env.data.object).toBe('proposal');
    expect(env.data.changed).toEqual({ status: { from: 'pending', to: 'confirmed' } });
  });

  it('keeps only `status` in `changed`, and never names who decided', () => {
    const env = buildEnvelope(decided, 'inst-1');
    expect(env.data.changed).not.toHaveProperty('decided_by');
    expect(JSON.stringify(env)).not.toContain('person-secret');
    expect(env.actor).toEqual({ type: 'human' });
  });

  it('is recordless and directed, and is not a catalog event an app can subscribe to', () => {
    expect(isRecordlessEvent('proposal.decided')).toBe(true);
    expect(isDirectedEvent('proposal.decided')).toBe(true);
    expect(isDirectedEvent('task.created')).toBe(false);
    expect(EVENT_TYPE_NAMES).not.toContain('proposal.decided');
    for (const t of EVENT_TYPE_NAMES) expect(DIRECTED_EVENT_NAMES).not.toContain(t);
  });

  it('is what docs/developers/events.md lists under directed events', () => {
    const doc = fs.readFileSync(path.resolve(__dirname, '../../docs/developers/events.md'), 'utf8');
    const section = doc.slice(doc.indexOf('## Directed events'), doc.indexOf('## The payload'));
    const rows = [...section.matchAll(/^\| `([a-z_]+\.[a-z_]+)` \|/gm)].map((m) => m[1]);
    expect(rows).toEqual([...DIRECTED_EVENT_NAMES]);
  });
});
