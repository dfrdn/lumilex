import type { z } from 'zod';
import { manilaToday } from '@/lib/dates';
import { codeFileSchema, type CodeFileShape } from './schema/code';
import { CARRIED_OVER_IDS, ruleSetFileSchema, type RuleSetFile } from './schema/rule-set';
import { rulesOfCourtFileSchema, type RulesOfCourtFile } from './schema/rules-of-court';

/*
 * What `npm run content:check` finds wrong with a content file, in words a
 * lawyer contributing a correction can act on. Pure: the script reads the
 * files and prints; these decide. Every problem names the file and a JSON
 * pointer to the value at fault.
 */

export interface ContentProblem {
  file: string;
  /** RFC 6901 pointer into the file: '/deadlines/0/dependsOn'. Empty for the whole file. */
  pointer: string;
  message: string;
}

export type Checked<T> = { value: T; problems: ContentProblem[] } | { value: null; problems: ContentProblem[] };

export function pointerOf(path: readonly PropertyKey[]): string {
  return path.map((p) => `/${String(p).replace(/~/g, '~0').replace(/\//g, '~1')}`).join('');
}

/** "data/rule-sets/x.json /deadlines/0/label: must be plain text" */
export function formatProblem(p: ContentProblem): string {
  return `${p.file}${p.pointer ? ` ${p.pointer}` : ''}: ${p.message}`;
}

function describeIssue(issue: z.core.$ZodIssue): string {
  switch (issue.code) {
    case 'unrecognized_keys':
      return `has ${issue.keys.length === 1 ? 'a field' : 'fields'} Lumilex doesn't know: ${issue.keys.map((k) => `"${k}"`).join(', ')}`;
    case 'invalid_type':
      return issue.input === undefined ? 'is missing' : `should be ${issue.expected === 'int' ? 'a whole number' : `a ${issue.expected}`}`;
    case 'too_big':
      return issue.origin === 'string'
        ? `is too long (at most ${issue.maximum} characters)`
        : issue.origin === 'array'
          ? `has too many entries (at most ${issue.maximum})`
          : `is too large (at most ${issue.maximum})`;
    case 'too_small':
      return issue.origin === 'array'
        ? `needs at least ${issue.minimum} ${issue.minimum === 1 ? 'entry' : 'entries'}`
        : issue.origin === 'string'
          ? 'is empty'
          : `is too small (at least ${issue.minimum})`;
    case 'invalid_value':
      return `must be one of ${issue.values.map((v) => JSON.stringify(v)).join(', ')}`;
    default:
      return issue.message;
  }
}

function parse<T>(file: string, schema: z.ZodType<T>, raw: unknown): Checked<T> {
  const result = schema.safeParse(raw);
  if (result.success) return { value: result.data, problems: [] };
  return {
    value: null,
    problems: result.error.issues.map((issue) => ({ file, pointer: pointerOf(issue.path), message: describeIssue(issue) })),
  };
}

function baseName(file: string): string {
  return (file.split('/').pop() ?? file).replace(/\.json$/, '');
}

/** Edit distance, for "did you mean". */
function distance(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cur = row[j];
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = cur;
    }
  }
  return row[b.length];
}

export function closest(target: string, options: readonly string[]): string | null {
  let best: string | null = null;
  let bestDistance = Infinity;
  for (const o of options) {
    const d = distance(target, o);
    if (d < bestDistance) { best = o; bestDistance = d; }
  }
  return best !== null && bestDistance <= Math.max(2, Math.floor(target.length / 3)) ? best : null;
}

/** The deadlines that depend on each other in a circle, as "a → b → a", or null. */
export function findCycle(deadlines: readonly { id: string; dependsOn?: string }[]): string[] | null {
  const parent = new Map(deadlines.map((d) => [d.id, d.dependsOn]));
  for (const start of parent.keys()) {
    const seen: string[] = [];
    let at: string | undefined = start;
    while (at !== undefined && parent.has(at)) {
      const i = seen.indexOf(at);
      if (i >= 0) return [...seen.slice(i), at];
      seen.push(at);
      at = parent.get(at);
    }
  }
  return null;
}

export const MAX_DAYS = 3650;

const TODO = /\bTODO\b/;

/** Every string in a parsed file still marked TODO, as a problem at its pointer. */
export function todoProblems(file: string, value: unknown, path: (string | number)[] = []): ContentProblem[] {
  if (typeof value === 'string') {
    return TODO.test(value)
      ? [{ file, pointer: pointerOf(path), message: 'is still a TODO from the issue draft; settle it against the source' }]
      : [];
  }
  if (Array.isArray(value)) return value.flatMap((v, i) => todoProblems(file, v, [...path, i]));
  if (value && typeof value === 'object') {
    return Object.entries(value).flatMap(([k, v]) => todoProblems(file, v, [...path, k]));
  }
  return [];
}

/** A rule set file: its shape, then what the shape cannot say. */
export function checkRuleSetFile(file: string, raw: unknown): Checked<RuleSetFile> {
  const parsed = parse(file, ruleSetFileSchema, raw);
  if (!parsed.value) return parsed;
  const set = parsed.value;
  const problems: ContentProblem[] = todoProblems(file, set);
  const at = (pointer: string, message: string) => problems.push({ file, pointer, message });

  if (set.id !== baseName(file)) at('/id', `is "${set.id}", but the file is named ${baseName(file)}.json; they must match`);
  if (set.sources.length === 0) at('/sources', 'needs at least one source: the rules or law the periods come from');
  if (set.carriedOverFrom !== undefined) {
    if (!CARRIED_OVER_IDS.includes(set.id)) {
      at('/carriedOverFrom', 'marks only the sets moved from the old built-in constants; a new set names who checked it under checkedBy');
    } else if (set.checkedBy.length > 0) {
      at('/carriedOverFrom', 'remove it: the set now names who checked it');
    }
  } else if (set.checkedBy.length === 0) {
    at('/checkedBy', 'needs at least one person who checked the periods against the signed copy or an official edition');
  }
  const today = manilaToday();
  set.checkedBy.forEach((c, i) => {
    if (c.on > today) at(`/checkedBy/${i}/on`, `is ${c.on}, after today (${today}); record the day the check was made`);
  });

  const ids = set.deadlines.map((d) => d.id);
  const seen = new Set<string>();
  set.deadlines.forEach((d, i) => {
    const here = `/deadlines/${i}`;
    if (seen.has(d.id)) at(`${here}/id`, `"${d.id}" is used by another deadline in this rule set; each deadline needs its own id`);
    seen.add(d.id);
    if (d.daysFromTrigger < 1 || d.daysFromTrigger > MAX_DAYS) {
      at(`${here}/daysFromTrigger`, `is ${d.daysFromTrigger}; a period must be between 1 and ${MAX_DAYS} days`);
    }
    if (d.entityType === 'hearing' && !d.hearingType?.trim()) at(`${here}/hearingType`, 'a hearing needs its type, such as "Initial Hearing"');
    if (d.isReglementary && !d.legalBasis.trim()) at(`${here}/legalBasis`, 'a reglementary deadline needs the rule that sets it');
    if (d.dependsOn !== undefined) {
      if (d.dependsOn === d.id) {
        at(`${here}/dependsOn`, 'a deadline cannot run from itself');
      } else if (!ids.includes(d.dependsOn)) {
        const guess = closest(d.dependsOn, ids.filter((x) => x !== d.id));
        at(`${here}/dependsOn`, `"${d.dependsOn}" is not a deadline in this rule set${guess ? `. Did you mean "${guess}"?` : ''}`);
      }
    }
  });

  const cycle = findCycle(set.deadlines.filter((d) => d.dependsOn !== d.id));
  if (cycle) {
    at('/deadlines', `these deadlines run from each other in a circle, so none of them has a start: ${cycle.join(' → ')}`);
  } else {
    set.deadlines.forEach((d, i) => {
      const from = d.dependsOn ? ids.indexOf(d.dependsOn) : -1;
      if (from > i) at(`/deadlines/${i}/dependsOn`, `"${d.dependsOn}" comes later in the list; put the deadline it runs from first`);
    });
  }

  return problems.length ? { value: null, problems } : { value: set, problems };
}

/** A code file: its shape, then numbering and history. */
export function checkCodeFile(file: string, raw: unknown): Checked<CodeFileShape> {
  const parsed = parse(file, codeFileSchema, raw);
  if (!parsed.value) return parsed;
  const code = parsed.value;
  const problems: ContentProblem[] = todoProblems(file, code);
  const at = (pointer: string, message: string) => problems.push({ file, pointer, message });

  if (code.code !== baseName(file)) at('/code', `is "${code.code}", but the file is named ${baseName(file)}.json; they must match`);
  if (code.meta.id !== code.code) at('/meta/id', `is "${code.meta.id}"; it must be the code's id, "${code.code}"`);
  if (code.provisions.length === 0) at('/provisions', 'has no provisions yet; run scripts/parse-legal-code.ts to fill it');

  const numbers = new Set<string>();
  code.provisions.forEach((p, i) => {
    const here = `/provisions/${i}`;
    if (numbers.has(p.number.toUpperCase())) at(`${here}/number`, `${p.number} appears twice in this code`);
    numbers.add(p.number.toUpperCase());
    const ordered = [...p.versions].sort((a, b) => a.seq - b.seq);
    if (ordered.some((v, k) => v.seq !== k)) {
      at(`${here}/versions`, `the history must be numbered 0, 1, 2… with no gaps; found ${ordered.map((x) => x.seq).join(', ')}`);
    }
    const latest = ordered[ordered.length - 1];
    if (latest && latest.text === null) {
      const index = p.versions.indexOf(latest);
      at(`${here}/versions/${index}/text`, 'the latest version must carry its text; only an earlier wording may be unknown (null), and it is never filled from memory');
    }
  });

  return problems.length ? { value: null, problems } : { value: code, problems };
}

/** The Rules of Court file: its shape, then that every section has its rule and appears once. */
export function checkRulesOfCourtFile(file: string, raw: unknown): Checked<RulesOfCourtFile> {
  const parsed = parse(file, rulesOfCourtFileSchema, raw);
  if (!parsed.value) return parsed;
  const data = parsed.value;
  const problems: ContentProblem[] = [];
  const rules = new Set(data.rules.map((r) => `${r.source}:${r.rule}`));
  const sections = new Set<string>();
  data.sections.forEach((s, i) => {
    const key = `${s.source}:${s.rule}:${s.section}`;
    if (sections.has(key)) problems.push({ file, pointer: `/sections/${i}`, message: `Rule ${s.rule}, Section ${s.section} (${s.source}) appears twice` });
    sections.add(key);
    if (!rules.has(`${s.source}:${s.rule}`)) {
      problems.push({ file, pointer: `/sections/${i}/rule`, message: `Rule ${s.rule} (${s.source}) has no entry under "rules"` });
    }
  });
  return problems.length ? { value: null, problems } : { value: data, problems };
}
