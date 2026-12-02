import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { checkCodeFile, checkRuleSetFile, checkRulesOfCourtFile, closest, findCycle, formatProblem, pointerOf } from './check';
import { loadContent } from './load';

const FILE = 'data/rule-sets/probe_set.json';

function ruleSet(overrides: Record<string, unknown> = {}) {
  return {
    format: 'lumilex.rule-set/1',
    id: 'probe_set',
    version: '1',
    name: 'Receipt of a probe order',
    triggerEventLabel: 'Date of receipt of the order',
    applicableMatterTypes: ['Litigation'],
    sources: [{ instrument: 'A.M. No. 19-10-20-SC', title: '2019 Amendments to the 1997 Rules of Civil Procedure' }],
    contributors: [{ name: 'A contributor' }],
    checkedBy: [{ name: 'A reviewer', on: '2026-11-30', against: 'signed copy' }],
    deadlines: [
      { id: 'file_answer', label: 'File Answer', legalBasis: 'Rule 11, Sec. 1', daysFromTrigger: 30, calendarType: 'calendar', entityType: 'deliverable', isReglementary: true },
      { id: 'pretrial_brief', label: 'Pre-Trial Brief', legalBasis: 'Rule 18, Sec. 6', daysFromTrigger: 3, calendarType: 'calendar', dependsOn: 'file_answer', entityType: 'deliverable', isReglementary: false },
    ],
    ...overrides,
  };
}

const messages = (raw: unknown, file = FILE) => checkRuleSetFile(file, raw).problems.map(formatProblem);

describe('rule set files', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date('2026-12-15T04:00:00Z')); });
  afterEach(() => { vi.useRealTimers(); });

  it('accepts a good one (the control)', () => {
    const r = checkRuleSetFile(FILE, ruleSet());
    expect(r.problems).toEqual([]);
    expect(r.value?.id).toBe('probe_set');
  });

  it('refuses a circle of deadlines', () => {
    const base = ruleSet();
    const deadlines = [{ ...base.deadlines[0], dependsOn: 'pretrial_brief' }, base.deadlines[1]];
    expect(messages(ruleSet({ deadlines }))).toEqual([
      `${FILE} /deadlines: these deadlines run from each other in a circle, so none of them has a start: file_answer → pretrial_brief → file_answer`,
    ]);
  });

  it('refuses a dependsOn that names no deadline, and suggests the near one', () => {
    const base = ruleSet();
    const deadlines = [base.deadlines[0], { ...base.deadlines[1], dependsOn: 'file_answr' }];
    expect(messages(ruleSet({ deadlines }))).toEqual([
      `${FILE} /deadlines/1/dependsOn: "file_answr" is not a deadline in this rule set. Did you mean "file_answer"?`,
    ]);
  });

  it('refuses HTML in a label', () => {
    const base = ruleSet();
    const deadlines = [{ ...base.deadlines[0], label: 'File <b>Answer</b>' }, base.deadlines[1]];
    expect(messages(ruleSet({ deadlines }))).toEqual([`${FILE} /deadlines/0/label: must be plain text, without HTML tags`]);
  });

  it('refuses an oversized string', () => {
    expect(messages(ruleSet({ name: 'x'.repeat(201) }))).toEqual([`${FILE} /name: is too long (at most 200 characters)`]);
  });

  it('refuses a field it does not know', () => {
    expect(messages(ruleSet({ autoFile: true }))).toEqual([`${FILE}: has a field Lumilex doesn't know: "autoFile"`]);
  });

  it('holds the semantics the schema cannot', () => {
    const base = ruleSet();
    const deadlines = [
      { ...base.deadlines[0], legalBasis: '', daysFromTrigger: 0 },
      { ...base.deadlines[1], id: 'file_answer', entityType: 'hearing' },
    ];
    expect(messages(ruleSet({ deadlines, sources: [], checkedBy: [] }), 'data/rule-sets/other_name.json')).toEqual([
      'data/rule-sets/other_name.json /id: is "probe_set", but the file is named other_name.json; they must match',
      'data/rule-sets/other_name.json /sources: needs at least one source: the rules or law the periods come from',
      'data/rule-sets/other_name.json /checkedBy: needs at least one person who checked the periods against the signed copy or an official edition',
      'data/rule-sets/other_name.json /deadlines/0/daysFromTrigger: is 0; a period must be between 1 and 3650 days',
      'data/rule-sets/other_name.json /deadlines/0/legalBasis: a reglementary deadline needs the rule that sets it',
      'data/rule-sets/other_name.json /deadlines/1/id: "file_answer" is used by another deadline in this rule set; each deadline needs its own id',
      'data/rule-sets/other_name.json /deadlines/1/hearingType: a hearing needs its type, such as "Initial Hearing"',
      'data/rule-sets/other_name.json /deadlines/1/dependsOn: a deadline cannot run from itself',
    ]);
  });

  it('refuses a deadline listed before the one it runs from', () => {
    const base = ruleSet();
    expect(messages(ruleSet({ deadlines: [base.deadlines[1], base.deadlines[0]] }))).toEqual([
      `${FILE} /deadlines/0/dependsOn: "file_answer" comes later in the list; put the deadline it runs from first`,
    ]);
  });

  it('refuses any value still marked TODO, wherever it is', () => {
    const base = ruleSet();
    const deadlines = [{ ...base.deadlines[0], legalBasis: 'TODO: the rule that sets it' }, { ...base.deadlines[1], notes: 'Runs from service. TODO check' }];
    expect(checkRuleSetFile(FILE, ruleSet({ deadlines, applicableMatterTypes: ['TODO'] })).problems.map((p) => p.pointer)).toEqual([
      '/applicableMatterTypes/0', '/deadlines/0/legalBasis', '/deadlines/1/notes',
    ]);
    expect(messages(ruleSet({ name: 'TODO: name' }))).toEqual([
      `${FILE} /name: is still a TODO from the issue draft; settle it against the source`,
    ]);
  });

  it('refuses a check dated after today', () => {
    expect(messages(ruleSet({ checkedBy: [{ name: 'A reviewer', on: '2026-12-16', against: 'signed copy' }] }))).toEqual([
      `${FILE} /checkedBy/0/on: is 2026-12-16, after today (2026-12-15); record the day the check was made`,
    ]);
  });

  it('lets only a set carried over from the old constants say it is unchecked', () => {
    const carried = 'data/rule-sets/litigation_mr.json';
    const unchecked = { id: 'litigation_mr', checkedBy: [], carriedOverFrom: 'RULE_SETS constants' };
    expect(messages(ruleSet(unchecked), carried)).toEqual([]);
    expect(messages(ruleSet({ checkedBy: [], carriedOverFrom: 'RULE_SETS constants' }))).toEqual([
      `${FILE} /carriedOverFrom: marks only the sets moved from the old built-in constants; a new set names who checked it under checkedBy`,
    ]);
    expect(messages(ruleSet({ ...unchecked, checkedBy: ruleSet().checkedBy }), carried)).toEqual([
      `${carried} /carriedOverFrom: remove it: the set now names who checked it`,
    ]);
  });

  it('refuses an impossible date', () => {
    expect(messages(ruleSet({ checkedBy: [{ name: 'A reviewer', on: '2026-02-30', against: 'signed copy' }] }))).toEqual([
      `${FILE} /checkedBy/0/on: is not a real date`,
    ]);
  });
});

describe('code files', () => {
  const fixture = JSON.parse(readFileSync('data/codes/__fixtures__/fixture.json', 'utf8'));
  const FIXTURE = 'data/codes/__fixtures__/fixture.json';

  it('accepts the fixture (the control)', () => {
    expect(checkCodeFile(FIXTURE, fixture).problems).toEqual([]);
  });

  it('refuses a null text on the latest version, which is never filled from memory', () => {
    const bad = structuredClone(fixture);
    bad.provisions[0].versions[0].text = null;
    expect(checkCodeFile(FIXTURE, bad).problems.map(formatProblem)).toEqual([
      `${FIXTURE} /provisions/0/versions/0/text: the latest version must carry its text; only an earlier wording may be unknown (null), and it is never filled from memory`,
    ]);
  });

  it('allows an unknown earlier wording', () => {
    const ok = structuredClone(fixture);
    const first = ok.provisions[0].versions[0];
    ok.provisions[0].versions = [{ ...first, text: null }, { ...first, seq: 1, change: 'amended' }];
    expect(checkCodeFile(FIXTURE, ok).problems).toEqual([]);
  });

  it('refuses a provision still marked TODO', () => {
    const bad = structuredClone(fixture);
    bad.provisions[0].heading = 'TODO: heading';
    expect(checkCodeFile(FIXTURE, bad).problems.map((p) => p.pointer)).toEqual(['/provisions/0/heading']);
  });

  it('refuses a gap in the history, a repeated number and a missing meta', () => {
    const bad = structuredClone(fixture);
    bad.provisions[0].versions[0].seq = 1;
    bad.provisions.push(structuredClone(fixture.provisions[0]));
    expect(checkCodeFile(FIXTURE, bad).problems.map((p) => p.pointer)).toEqual([
      '/provisions/0/versions', '/provisions/1/number',
    ]);
    const noMeta = structuredClone(fixture);
    delete noMeta.meta;
    expect(checkCodeFile(FIXTURE, noMeta).problems.map(formatProblem)).toEqual([`${FIXTURE} /meta: is missing`]);
  });
});

describe('the Rules of Court file', () => {
  const FILE_ROC = 'data/rules-of-court/sections.json';
  const section = (rule: number, n: number) => ({
    source: 'civil', part: null, rule, ruleTitle: 'Probe Rule', heading: null, section: n, title: `Probe section ${n}`, text: 'A section of the probe rule.',
  });
  const roc = (overrides: Record<string, unknown> = {}) => ({
    format: 'lumilex.rules-of-court/1',
    app: { id: 'rules-of-court', name: 'Rules of Court', description: 'The probe rules.' },
    rules: [{ source: 'civil', part: null, rule: 1, title: 'Probe Rule', sectionCount: 2 }],
    sections: [section(1, 1), section(1, 2)],
    ...overrides,
  });

  it('accepts a good one (the control)', () => {
    expect(checkRulesOfCourtFile(FILE_ROC, roc()).problems).toEqual([]);
  });

  it('refuses a section that appears twice', () => {
    expect(checkRulesOfCourtFile(FILE_ROC, roc({ sections: [section(1, 1), section(1, 1)] })).problems.map(formatProblem)).toEqual([
      `${FILE_ROC} /sections/1: Rule 1, Section 1 (civil) appears twice`,
    ]);
  });

  it('refuses a section whose rule has no header', () => {
    expect(checkRulesOfCourtFile(FILE_ROC, roc({ sections: [section(2, 1)] })).problems.map(formatProblem)).toEqual([
      `${FILE_ROC} /sections/0/rule: Rule 2 (civil) has no entry under "rules"`,
    ]);
  });

  it('refuses HTML in a section', () => {
    const sections = [{ ...section(1, 1), text: 'A <script>probe</script>' }];
    expect(checkRulesOfCourtFile(FILE_ROC, roc({ sections })).problems.map(formatProblem)).toEqual([
      `${FILE_ROC} /sections/0/text: must be plain text, without HTML tags`,
    ]);
  });
});

describe('the committed content', () => {
  it('passes its own check', () => {
    expect(loadContent(process.cwd()).problems.map(formatProblem)).toEqual([]);
  });
});

describe('helpers', () => {
  it('escapes JSON pointers', () => {
    expect(pointerOf(['a/b', 'c~d', 0])).toBe('/a~1b/c~0d/0');
  });
  it('finds circles and near names', () => {
    expect(findCycle([{ id: 'a', dependsOn: 'b' }, { id: 'b' }])).toBeNull();
    expect(findCycle([{ id: 'a', dependsOn: 'b' }, { id: 'b', dependsOn: 'a' }])).toEqual(['a', 'b', 'a']);
    expect(closest('labor_mr', ['labor_appeal_memo', 'labor_mrx'])).toBe('labor_mrx');
    expect(closest('zzz', ['file_answer'])).toBeNull();
  });
});
