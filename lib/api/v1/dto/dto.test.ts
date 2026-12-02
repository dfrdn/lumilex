import { describe, expect, it } from 'vitest';
import { CLIENT_COLUMNS, toClient } from './clients';
import { MATTER_COLUMNS, toMatter } from './matters';
import { SUBJECT_COLUMNS, toSubject } from './subjects';
import { DELIVERABLE_COLUMNS, toDeliverable } from './deliverables';
import { TASK_COLUMNS, toTask } from './tasks';
import { DEADLINE_COLUMNS, HEARING_COLUMNS, MEETING_COLUMNS, deadlineItem, hearingItem, meetingItem } from './calendar';
import { FILE_COLUMNS, toFile } from './files';
import { TIME_COLUMNS, toTimeEntry } from './time';
import { INVOICE_COLUMNS, PAYMENT_COLUMNS, toInvoice } from './invoices';
import { PERSON_COLUMNS, toPerson } from './people';
import { DELIVERABLE_STATUS } from '@/lib/deliverable-status';

/*
 * Every DTO is an allowlist. The fixture rows below carry every sensitive
 * column the tables have, filled in, and no converter may let one through —
 * by its own name or by its value — and no column list may ask for one.
 */

const SECRET = 'SECRET-VALUE-NEVER-SERVED';
const SENSITIVE = {
  tin: SECRET, monthly_salary: SECRET, notes: SECRET, remarks: SECRET, case_description: SECRET,
  receivables_note: SECRET, billing_settings: SECRET, line_items: SECRET, expense_items: SECRET,
  reference_number: SECRET, docx_storage_path: SECRET, pdf_storage_path: SECRET, identifier: SECRET,
  mobile_number: SECRET, discount: SECRET, receivables: SECRET, deposit_balance: SECRET, point_persons: SECRET,
  auth_user_id: SECRET, signature_url: SECRET, outcome: SECRET,
};
const FORBIDDEN_FIELDS = Object.keys(SENSITIVE);

const row = (extra: Record<string, unknown>) => ({ ...SENSITIVE, notion_id: 'x-1', name: 'Name', ...extra });

const converted: [string, unknown][] = [
  ['client', toClient(row({ client_code: 7 }))],
  ['matter', toMatter(row({ team_person_ids: ['p'] }))],
  ['subject', toSubject(row({ subject_id: 's-1', type: 'corporation' }))],
  ['deliverable', toDeliverable(row({ status: DELIVERABLE_STATUS.FILED_OR_SENT_OUT }))],
  ['task', toTask(row({}))],
  ['hearing', hearingItem(row({ date: '2026-12-01T01:00:00+00:00' }))],
  ['meeting', meetingItem(row({ date_start: '2026-12-01T01:00:00+00:00' }))],
  ['deadline', deadlineItem(row({ external_due_date: '2026-12-01' }))],
  ['file', toFile(row({ file_urls: [{ name: 'a.pdf', path: `${SECRET}/a.pdf` }] }))],
  ['time', toTimeEntry(row({ hours: 1, minutes: 30 }))],
  ['invoice', toInvoice(row({ id: 3 }), [row({ id: 1, amount: 10 })])],
  ['person', toPerson(row({ person_id: 'p-1' }))],
];

const COLUMN_LISTS: [string, string][] = [
  ['clients', CLIENT_COLUMNS], ['matters', MATTER_COLUMNS], ['subjects', SUBJECT_COLUMNS],
  ['deliverables', DELIVERABLE_COLUMNS], ['tasks', TASK_COLUMNS], ['hearings', HEARING_COLUMNS],
  ['meetings', MEETING_COLUMNS], ['deadlines', DEADLINE_COLUMNS], ['files', FILE_COLUMNS], ['time', TIME_COLUMNS],
  ['invoices', INVOICE_COLUMNS], ['payments', PAYMENT_COLUMNS], ['people', PERSON_COLUMNS],
];

function keysDeep(value: unknown, out: string[] = []): string[] {
  if (Array.isArray(value)) value.forEach((v) => keysDeep(v, out));
  else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) { out.push(k); keysDeep(v, out); }
  }
  return out;
}

describe('the API’s DTOs', () => {
  it.each(converted)('%s carries no sensitive field, by name or by value', (_name, dto) => {
    const keys = keysDeep(dto);
    for (const f of FORBIDDEN_FIELDS) expect(keys, f).not.toContain(f);
    expect(JSON.stringify(dto)).not.toContain(SECRET);
  });

  it.each(COLUMN_LISTS)('%s asks the database for no sensitive column, and never for all of them', (_name, columns) => {
    const list = columns.split(',').map((c) => c.trim());
    expect(list).not.toContain('*');
    for (const f of FORBIDDEN_FIELDS) expect(list, f).not.toContain(f);
  });

  it('says what a deliverable’s status means, by role', () => {
    const filed = toDeliverable(row({ status: DELIVERABLE_STATUS.FILED_OR_SENT_OUT }));
    expect(filed).toMatchObject({ is_finalized: true, is_closed: true, is_handed_off: true });
    const drafting = toDeliverable(row({ status: DELIVERABLE_STATUS.DRAFTING }));
    expect(drafting).toMatchObject({ is_finalized: false, is_closed: false, is_handed_off: false });
  });

  it('shows a file’s attachments by name, never by where they are stored', () => {
    const file = toFile(row({ file_urls: [{ name: 'a.pdf', path: 'firm/a.pdf' }, { name: 'b.pdf', url: 'x' }] }));
    expect(file.attachments).toEqual([
      { index: 0, name: 'a.pdf', downloadable: true },
      { index: 1, name: 'b.pdf', downloadable: false },
    ]);
  });
});
