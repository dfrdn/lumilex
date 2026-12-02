import { describe, expect, it } from 'vitest';
import { parsePayload, readEvidence, withEdits } from './payloads';

describe('parsePayload', () => {
  it('takes a task as lib/core takes one, less the matter', () => {
    const ok = parsePayload('task', { name: 'Call the clerk', due_date: '2026-12-10', assignee_ids: ['user-1'] });
    expect(ok.ok).toBe(true);
    const withMatter = parsePayload('task', { name: 'x', matter_id: 'matter-1' });
    expect(withMatter.ok).toBe(false);
  });

  it('refuses a task with no name, or a bad day', () => {
    expect(parsePayload('task', {}).ok).toBe(false);
    expect(parsePayload('task', { name: '  ' }).ok).toBe(false);
    const bad = parsePayload('task', { name: 'x', due_date: '10/12/2026' });
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.problems[0].pointer).toBe('/payload/due_date');
  });

  it('refuses a day shaped right that is not on the calendar', () => {
    const task = parsePayload('task', { name: 'x', due_date: '2026-02-30' });
    expect(task.ok).toBe(false);
    if (!task.ok) expect(task.problems[0]).toEqual({ pointer: '/payload/due_date', detail: 'not a calendar day' });
    const chain = parsePayload('deadline_chain', { rule_set_id: 'rs-1', trigger_date: '2026-02-30' });
    expect(chain.ok).toBe(false);
    if (!chain.ok) expect(chain.problems[0].pointer).toBe('/payload/trigger_date');
    expect(withEdits('task', { name: 'x' }, { due_date: '2027-02-29' }).ok).toBe(false);
    expect(parsePayload('deadline_chain', { rule_set_id: 'rs-1', trigger_date: '2028-02-29' }).ok).toBe(true);
  });

  it('takes a deadline chain by rule set and trigger day', () => {
    expect(parsePayload('deadline_chain', { rule_set_id: 'rs-1', trigger_date: '2026-12-01' }).ok).toBe(true);
    expect(parsePayload('deadline_chain', { rule_set_id: 'rs-1' }).ok).toBe(false);
  });

  it('refuses a kind no app may suggest', () => {
    expect(parsePayload('file_entry', {}).ok).toBe(false);
    expect(parsePayload('delete_matter', {}).ok).toBe(false);
  });
});

describe('withEdits', () => {
  it('lays a person’s edits over the proposal and parses the result', () => {
    const r = withEdits('task', { name: 'Draft reply', due_date: '2026-12-10' }, { due_date: '2026-12-12' });
    expect(r.ok && r.value.payload).toEqual({ name: 'Draft reply', due_date: '2026-12-12' });
  });

  it('never moves the suggestion to another matter', () => {
    expect(withEdits('task', { name: 'x' }, { matter_id: 'matter-2' }).ok).toBe(false);
  });

  it('refuses edits that are not an object', () => {
    expect(withEdits('task', { name: 'x' }, ['name']).ok).toBe(false);
    expect(withEdits('task', { name: 'x' }, 'x').ok).toBe(false);
  });
});

describe('readEvidence', () => {
  it('keeps only labels and https links', () => {
    expect(readEvidence([
      { label: 'Order of 3 Dec', url: 'https://docket.example.com/o/1' },
      { label: 'bad', url: 'javascript:alert(1)' },
      { label: '' },
      'text',
    ])).toEqual([{ label: 'Order of 3 Dec', url: 'https://docket.example.com/o/1' }]);
    expect(readEvidence(null)).toEqual([]);
  });
});
