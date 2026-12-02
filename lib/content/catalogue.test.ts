import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { CONTENT_DIRS } from './files';
import { catalogueInput, loadContent } from './load';
import { renderContentCatalogue } from './catalogue';
import { jsonSchemaText, PUBLISHED_SCHEMAS, type PublishedSchemaName } from './schema';
import { APPS } from '@/lib/apps/registry';

const ROOT = process.cwd();

describe('the content catalogue', () => {
  it('registers a code from its file alone: the fixture appears with no code edit', () => {
    const content = loadContent(ROOT, { codeDirs: [CONTENT_DIRS.codes, `${CONTENT_DIRS.codes}/__fixtures__`], skipRulesOfCourt: true });
    expect(content.problems).toEqual([]);
    const text = renderContentCatalogue(catalogueInput(content));
    expect(text).toContain("id: 'fixture-code', name: 'Fixture Code'");
    expect(text).toContain("content: { type: 'code', codeId: 'fixture' }");
  });

  it('keeps the fixtures out of the real catalogue', () => {
    expect(APPS.some((a) => a.id === 'fixture-code')).toBe(false);
  });

  it('is current with data/ (npm run content:check -- --write)', () => {
    const text = renderContentCatalogue(catalogueInput(loadContent(ROOT)));
    expect(readFileSync('lib/apps/content.generated.ts', 'utf8')).toBe(text);
  });

  it('publishes current JSON Schemas', () => {
    for (const name of Object.keys(PUBLISHED_SCHEMAS) as PublishedSchemaName[]) {
      expect(readFileSync(`public/schemas/${name}.v1.json`, 'utf8'), name).toBe(jsonSchemaText(name));
    }
  });

  it('gives every content app what the Apps page asks of it', () => {
    const content = APPS.filter((a) => a.kind === 'content');
    expect(content.map((a) => a.id)).toEqual(['rules-of-court', 'labor-code', 'corporation-code', 'deadline-rule-sets']);
    for (const app of content) expect(app.content, app.id).toBeDefined();
  });
});
