import { describe, expect, it } from 'vitest';
import { endpoints } from './endpoints';
import { claimsRecordScope, decideRecordScope, recordScopeFor, recordScopeOf, type RecordScope } from './record-scope';

const matter: RecordScope = { type: 'matter', id: 'matter-1' };
const decide = (id: keyof typeof endpoints, scope: RecordScope, params: Record<string, string> = {}, query: Record<string, string> = {}) =>
  decideRecordScope({ rules: endpoints[id].recordScope, scope, method: endpoints[id].method, params, query });

describe('a token held to one record', () => {
  it('reads the record itself, and lists only filtered to it', () => {
    expect(decide('getMatter', matter, { id: 'matter-1' })).toEqual({ ok: true });
    expect(decide('listDeliverables', matter, {}, { matter_id: 'matter-1' })).toEqual({ ok: true });
    expect(decide('listTasks', matter, {}, { matter_id: 'matter-1' })).toEqual({ ok: true });
  });

  it('is refused another record, and a list not filtered to its own', () => {
    expect(decide('getMatter', matter, { id: 'matter-2' })).toEqual({ ok: false });
    expect(decide('listDeliverables', matter, {}, {})).toEqual({ ok: false });
    expect(decide('listDeliverables', matter, {}, { matter_id: 'matter-2' })).toEqual({ ok: false });
    expect(decide('listMatters', matter)).toEqual({ ok: false });
    expect(decide('listPeople', matter)).toEqual({ ok: false });
    expect(decide('listEvents', matter)).toEqual({ ok: false });
  });

  it('asks the database which record a row belongs to, as the viewer', () => {
    expect(decide('getDeliverable', matter, { id: 'd-1' })).toEqual({ ok: 'lookup', table: 'deliverables', key: 'notion_id', column: 'matter_id', id: 'd-1' });
    expect(decide('getFileContent', matter, { id: 'file-1' })).toEqual({ ok: 'lookup', table: 'files', key: 'notion_id', column: 'matter_id', id: 'file-1' });
    expect(decide('getInvoice', { type: 'client', id: 'c-1' }, { id: '12' })).toEqual({ ok: 'lookup', table: 'invoices', key: 'id', column: 'client_id', id: '12' });
  });

  it('never writes, whatever the endpoint says', () => {
    expect(decideRecordScope({ rules: 'any', scope: matter, method: 'POST', params: {}, query: {} })).toEqual({ ok: false });
    expect(decide('createTask', matter)).toEqual({ ok: false });
    expect(decide('updateTask', matter, { id: 't' })).toEqual({ ok: false });
  });

  it('says who is calling, which reaches no record', () => {
    expect(decide('me', matter)).toEqual({ ok: true });
    expect(decide('meta', { type: 'subject', id: 's' })).toEqual({ ok: true });
  });

  it('refuses every endpoint that has not said how it is scoped', () => {
    for (const [name, e] of Object.entries(endpoints)) {
      if (e.recordScope !== undefined) continue;
      expect(decideRecordScope({ rules: undefined, scope: matter, method: e.method, params: { id: 'matter-1' }, query: { matter_id: 'matter-1' } }), name)
        .toEqual({ ok: false });
    }
  });

  it('gives no write endpoint a rule, so a later read-write token could not inherit one', () => {
    for (const [name, e] of Object.entries(endpoints)) {
      if (e.method !== 'GET') expect(e.recordScope, name).toBeUndefined();
    }
  });
});

describe('the scope a context becomes', () => {
  it('opens a deliverable’s matter, and a deliverable without one by itself', () => {
    expect(recordScopeFor({ type: 'deliverable', id: 'd-1', matter_id: 'm-1' })).toEqual({ type: 'matter', id: 'm-1' });
    expect(recordScopeFor({ type: 'deliverable', id: 'd-1' })).toEqual({ type: 'deliverable', id: 'd-1' });
    expect(recordScopeFor({ type: 'subject', id: 's-1' })).toEqual({ type: 'subject', id: 's-1' });
    expect(recordScopeFor({ type: 'firm', id: 'x' })).toBeNull();
  });

  it('reads a malformed scope as one that refuses, never as none', () => {
    expect(claimsRecordScope({ record_scope: 'matter-1' })).toBe(true);
    expect(recordScopeOf({ record_scope: 'matter-1' })).toBeNull();
    expect(recordScopeOf({ record_scope: { type: 'firm', id: 'x' } })).toBeNull();
    expect(claimsRecordScope({})).toBe(false);
    expect(recordScopeOf({ record_scope: { type: 'client', id: 'c-1' } })).toEqual({ type: 'client', id: 'c-1' });
  });
});
