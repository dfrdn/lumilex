import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/*
 * Where the content files live, and reading them. Node-only: used by the
 * content scripts and the tests, never by a page.
 */

export const CONTENT_DIRS = {
  ruleSets: 'data/rule-sets',
  codes: 'data/codes',
  rulesOfCourt: 'data/rules-of-court/sections.json',
} as const;

export interface RawContentFile {
  /** Repository-relative path, as problems print it. */
  file: string;
  raw: unknown;
}

/** Every *.json directly in a directory (not its subdirectories, so __fixtures__ stays out). */
export function readJsonDir(root: string, dir: string): RawContentFile[] {
  const abs = join(root, dir);
  if (!existsSync(abs)) return [];
  return readdirSync(abs, { withFileTypes: true })
    .filter((e) => e.isFile() && e.name.endsWith('.json'))
    .map((e) => e.name)
    .sort()
    .map((name) => ({ file: `${dir}/${name}`, raw: readJsonFile(root, `${dir}/${name}`) }));
}

export function readJsonFile(root: string, file: string): unknown {
  const text = readFileSync(join(root, file), 'utf8');
  try {
    return JSON.parse(text);
  } catch (err) {
    throw new Error(`${file}: not valid JSON (${(err as Error).message})`);
  }
}
