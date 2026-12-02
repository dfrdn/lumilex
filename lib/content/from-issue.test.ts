import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { ISSUE_LABELS, draftRuleSetFromIssue, parseDeadlineLine } from './from-issue';
import { checkRuleSetFile } from './check';

const BODY = `### What should this rule set be called?

Receipt of Probe Judgment

### What starts the clock?

Date of receipt of the probe judgment

### Which kinds of matter does it apply to?

Litigation

### Each deadline

File Notice of Appeal; 15 calendar days; after the trigger; Rule 41, Sec. 3; reglementary
File Appellant's Brief; 45 working days; after File Notice of Appeal; Rule 44, Sec. 7

### Where is the signed copy or official edition?

A.M. No. 19-10-20-SC, https://example.org/rules.pdf

### Who checked it, and when?

A Reviewer, 2026-11-20, signed copy

### Source

- [X] Not from a website's HTML alone — I read the signed copy or an official edition.
`;

const withAnswer = (label: string, answer: string) =>
  BODY.replace(new RegExp(`(### ${label.replace(/[?,]/g, '\\$&')}\\n\\n)[^#]*`), `$1${answer}\n\n`);

describe('drafting a rule set from an issue', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date('2026-11-28T04:00:00Z')); });
  afterEach(() => { vi.useRealTimers(); });

  it('asks the questions the issue form asks', () => {
    const form = readFileSync('.github/ISSUE_TEMPLATE/new-rule-set.yml', 'utf8');
    for (const label of Object.values(ISSUE_LABELS)) expect(form, label).toContain(`label: ${label}`);
  });

  it('drafts a file the check accepts once the maintainer names it', () => {
    const draft = draftRuleSetFromIssue(BODY);
    expect(draft.id).toBe('receipt_of_probe_judgment');
    expect(draft.deadlines).toEqual([
      { id: 'file_notice_of_appeal', label: 'File Notice of Appeal', legalBasis: 'Rule 41, Sec. 3', daysFromTrigger: 15, calendarType: 'calendar', entityType: 'deliverable', isReglementary: true },
      { id: 'file_appellant_s_brief', label: "File Appellant's Brief", legalBasis: 'Rule 44, Sec. 7', daysFromTrigger: 45, calendarType: 'business', entityType: 'deliverable', isReglementary: false, dependsOn: 'file_notice_of_appeal' },
    ]);
    expect(draft.sources).toEqual([{ instrument: 'A.M. No. 19-10-20-SC', title: 'A.M. No. 19-10-20-SC', url: 'https://example.org/rules.pdf' }]);
    expect(draft.checkedBy).toEqual([{ name: 'A Reviewer', on: '2026-11-20', against: 'signed copy' }]);
    expect(checkRuleSetFile(`data/rule-sets/${draft.id}.json`, draft).problems).toEqual([]);
  });

  it('leaves what it cannot tell for a person to settle', () => {
    const d = parseDeadlineLine('Hearing on the probe; 10 days; after the reply', []);
    expect(d.entityType).toBe('hearing');
    expect(d.hearingType).toMatch(/^TODO/);
    expect(d.dependsOn).toBe('todo_the_reply');
    expect(checkRuleSetFile('data/rule-sets/x.json', { ...draftRuleSetFromIssue(''), id: 'x' }).problems.length).toBeGreaterThan(0);
  });

  it('a draft that still has a TODO fails the check, at the TODO', () => {
    const draft = draftRuleSetFromIssue(withAnswer(ISSUE_LABELS.deadlines, 'Hearing on the probe; 10 days; after the trigger; ; reglementary'));
    expect(draft.deadlines[0].legalBasis).toMatch(/^TODO/);
    expect(draft.deadlines[0].hearingType).toMatch(/^TODO/);
    const pointers = checkRuleSetFile(`data/rule-sets/${draft.id}.json`, draft).problems.map((p) => p.pointer);
    expect(pointers).toContain('/deadlines/0/legalBasis');
    expect(pointers).toContain('/deadlines/0/hearingType');
  });

  it('never states a check the issue did not: no date, no kind of source', () => {
    const draft = draftRuleSetFromIssue(withAnswer(ISSUE_LABELS.checkedBy, 'Somebody'));
    expect(draft.checkedBy).toEqual([{ name: 'Somebody', on: 'TODO', against: 'TODO' }]);
    const pointers = checkRuleSetFile(`data/rule-sets/${draft.id}.json`, draft).problems.map((p) => p.pointer);
    expect(pointers).toContain('/checkedBy/0/on');
    expect(pointers).toContain('/checkedBy/0/against');
  });

  it('reads an official edition as one', () => {
    expect(draftRuleSetFromIssue(withAnswer(ISSUE_LABELS.checkedBy, 'A Reviewer, 2026-11-20, official edition')).checkedBy)
      .toEqual([{ name: 'A Reviewer', on: '2026-11-20', against: 'official edition' }]);
  });
});
