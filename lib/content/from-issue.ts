import { RULE_SET_FORMAT, type RuleSetFile } from './schema/rule-set';

/*
 * A first draft of a rule set file from the body of a "New rule set" issue
 * (.github/ISSUE_TEMPLATE/new-rule-set.yml). For a maintainer to read, fix
 * and commit: nothing turns an issue into a commit by itself. Whatever the
 * body leaves unclear is written as "TODO: …" so content:check refuses the
 * draft until a person has decided it.
 */

/** The issue form's questions, exactly as the form labels them. */
export const ISSUE_LABELS = {
  name: 'What should this rule set be called?',
  trigger: 'What starts the clock?',
  matterTypes: 'Which kinds of matter does it apply to?',
  deadlines: 'Each deadline',
  sources: 'Where is the signed copy or official edition?',
  checkedBy: 'Who checked it, and when?',
} as const;

/** The issue body's answers, keyed by question. GitHub renders each as "### <label>" then the answer. */
export function issueSections(body: string): Map<string, string> {
  const out = new Map<string, string>();
  const parts = body.replace(/\r\n/g, '\n').split(/^###\s+/m).slice(1);
  for (const part of parts) {
    const nl = part.indexOf('\n');
    const label = (nl < 0 ? part : part.slice(0, nl)).trim();
    const value = (nl < 0 ? '' : part.slice(nl + 1)).trim();
    out.set(label, value === '_No response_' ? '' : value);
  }
  return out;
}

export function slugId(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 60) || 'todo_name';
}

const lines = (s: string | undefined) => (s ?? '').split('\n').map((l) => l.replace(/^[-*]\s+/, '').trim()).filter(Boolean);

type Deadline = RuleSetFile['deadlines'][number];

/**
 * One deadline per line: "File Answer; 30 calendar days; after the trigger;
 * Rule 11, Sec. 1; reglementary". Working days count as business days.
 */
export function parseDeadlineLine(line: string, earlier: readonly Deadline[]): Deadline {
  const [label = '', period = '', after = '', basis = '', ...rest] = line.split(';').map((p) => p.trim());
  const days = /(\d+)/.exec(period);
  const business = /working|business/i.test(period);
  const afterWhat = after.replace(/^(after|from)\s+/i, '').trim();
  const runsFromTrigger = !afterWhat || /^(the\s+)?trigger|^receipt|^service|^notice/i.test(afterWhat);
  const from = runsFromTrigger ? null : earlier.find((d) => d.label.toLowerCase() === afterWhat.toLowerCase());
  const reglementary = rest.some((r) => /reglementary|jurisdictional|non-extendable/i.test(r));
  const notes = rest.filter((r) => !/^reglementary$/i.test(r)).join('; ');
  const d: Deadline = {
    id: slugId(label),
    label: label || 'TODO: what is due',
    legalBasis: basis || (reglementary ? 'TODO: the rule that sets it' : ''),
    daysFromTrigger: days ? Number(days[1]) : 0,
    calendarType: business ? 'business' : 'calendar',
    entityType: /^hearing\b/i.test(label) ? 'hearing' : 'deliverable',
    isReglementary: reglementary,
  };
  if (!runsFromTrigger) d.dependsOn = from ? from.id : `todo_${slugId(afterWhat)}`;
  if (d.entityType === 'hearing') d.hearingType = 'TODO: hearing type';
  if (notes) d.notes = notes;
  return d;
}

type DraftCheck = { name: string; on: string; against: RuleSetFile['checkedBy'][number]['against'] | 'TODO' };

/**
 * A rule set file as drafted, which may not be one yet: a check whose date or
 * kind of source the issue did not state reads 'TODO', and the schema refuses
 * it. The attestation is never filled in for the person who made it.
 */
export type RuleSetDraft = Omit<RuleSetFile, 'checkedBy'> & { checkedBy: DraftCheck[] };

export function draftRuleSetFromIssue(body: string): RuleSetDraft {
  const s = issueSections(body);
  const name = s.get(ISSUE_LABELS.name) ?? '';
  const deadlines: Deadline[] = [];
  for (const line of lines(s.get(ISSUE_LABELS.deadlines))) deadlines.push(parseDeadlineLine(line, deadlines));

  const sources = lines(s.get(ISSUE_LABELS.sources)).map((l) => {
    const url = /(https:\/\/\S+)/.exec(l)?.[1];
    const text = l.replace(/https:\/\/\S+/, '').replace(/[,;:\s]+$/, '').trim() || 'TODO: the instrument';
    return url ? { instrument: text, title: text, url } : { instrument: text, title: text };
  });

  const checkedBy = lines(s.get(ISSUE_LABELS.checkedBy)).map((l): DraftCheck => {
    const on = /(\d{4}-\d{2}-\d{2})/.exec(l)?.[1] ?? 'TODO';
    const against = /signed/i.test(l) ? 'signed copy' : /official/i.test(l) ? 'official edition' : 'TODO';
    const who = l.split(/[,;]/)[0].replace(/\d{4}-\d{2}-\d{2}/, '').trim() || 'TODO: who checked it';
    return { name: who, on, against };
  });

  const matterTypes = (s.get(ISSUE_LABELS.matterTypes) ?? '').split(/[,\n]/).map((t) => t.trim()).filter(Boolean);

  return {
    $schema: '../../public/schemas/rule-set.v1.json',
    format: RULE_SET_FORMAT,
    id: slugId(name),
    version: '1',
    name: name || 'TODO: name',
    triggerEventLabel: s.get(ISSUE_LABELS.trigger) || 'TODO: what starts the clock',
    applicableMatterTypes: matterTypes.length ? matterTypes : ['TODO'],
    sources,
    contributors: [],
    checkedBy,
    deadlines,
  };
}
