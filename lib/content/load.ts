import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { checkCodeFile, checkRuleSetFile, checkRulesOfCourtFile, type ContentProblem } from './check';
import { CONTENT_DIRS, readJsonDir, readJsonFile } from './files';
import type { CatalogueInput } from './catalogue';
import type { CodeFileShape, RuleSetFile, RulesOfCourtFile } from './schema';

/*
 * Every content file under a root, checked. The scripts (content:check,
 * content:import, content:preview) and the tests read content through this,
 * so nothing imports a file the check would refuse.
 */

export interface LoadedContent {
  ruleSets: { file: string; value: RuleSetFile }[];
  codes: { file: string; value: CodeFileShape }[];
  rulesOfCourt: { file: string; value: RulesOfCourtFile } | null;
  problems: ContentProblem[];
}

export interface LoadOptions {
  /** Directories of code files to read instead of data/codes (the tests' fixtures). */
  codeDirs?: readonly string[];
  /** Skip the Rules of Court file (it is large and most callers don't need it). */
  skipRulesOfCourt?: boolean;
}

export function loadContent(root: string, opts: LoadOptions = {}): LoadedContent {
  const out: LoadedContent = { ruleSets: [], codes: [], rulesOfCourt: null, problems: [] };

  const ids = new Map<string, string>();
  for (const { file, raw } of readJsonDir(root, CONTENT_DIRS.ruleSets)) {
    const r = checkRuleSetFile(file, raw);
    out.problems.push(...r.problems);
    if (r.value) out.ruleSets.push({ file, value: r.value });
  }

  for (const dir of opts.codeDirs ?? [CONTENT_DIRS.codes]) {
    for (const { file, raw } of readJsonDir(root, dir)) {
      const r = checkCodeFile(file, raw);
      out.problems.push(...r.problems);
      if (!r.value) continue;
      const clash = ids.get(r.value.app.id);
      if (clash) out.problems.push({ file, pointer: '/app/id', message: `"${r.value.app.id}" is already the app id of ${clash}` });
      ids.set(r.value.app.id, file);
      out.codes.push({ file, value: r.value });
    }
  }

  if (!opts.skipRulesOfCourt && existsSync(join(root, CONTENT_DIRS.rulesOfCourt))) {
    const file = CONTENT_DIRS.rulesOfCourt;
    const r = checkRulesOfCourtFile(file, readJsonFile(root, file));
    out.problems.push(...r.problems);
    if (r.value) out.rulesOfCourt = { file, value: r.value };
  }
  return out;
}

/** What the generated catalogue is rendered from. */
export function catalogueInput(content: LoadedContent): CatalogueInput {
  return {
    rulesOfCourt: content.rulesOfCourt ? { app: content.rulesOfCourt.value.app } : null,
    codes: content.codes.map(({ value }) => ({ code: value.code, position: value.meta.position, app: value.app })),
    ruleSets: content.ruleSets.map(({ value }) => ({ id: value.id })),
  };
}
