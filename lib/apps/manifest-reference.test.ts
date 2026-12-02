import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { connectedManifestSchema } from './connected-manifest';
import { MANIFEST_FIELD_RULES, manifestFieldTable, withManifestReference } from './manifest-reference';

describe('the generated manifest reference', () => {
  it('has a row for every field the schema takes, and a rule entry for each', () => {
    const fields = Object.keys(connectedManifestSchema.shape);
    expect(Object.keys(MANIFEST_FIELD_RULES).sort()).toEqual([...fields].sort());
    const table = manifestFieldTable();
    for (const f of fields) expect(table).toContain(`| \`${f}\` |`);
  });

  it('reads its limits from the schema', () => {
    expect(manifestFieldTable()).toMatch(/\| `name` \| required \| text, at most 60 characters \|/);
    expect(manifestFieldTable()).toMatch(/\| `redirectUris` \| required \| a list of 1–5 items/);
  });

  it('is current in docs/developers/manifest.md', () => {
    const doc = readFileSync('docs/developers/manifest.md', 'utf8');
    expect(withManifestReference(doc)).toBe(doc);
  });
});
