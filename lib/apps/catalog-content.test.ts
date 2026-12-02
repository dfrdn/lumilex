import { describe, expect, it } from 'vitest';
import type { RuleSetFile } from '@/lib/content/schema';
import type { CatalogContentEntry } from './catalog';
import { contentPackDocument } from './catalog-content';

const entry: CatalogContentEntry = {
  id: 'example.lawyer.nlrc-2026', kind: 'content', publisher: 'lawyer', name: 'NLRC 2026', summary: 'Rule sets.',
  categories: ['deadlines'], content: { format: 'lumilex.rule-set/1', url: 'https://lawyer.example/nlrc.json', sha256: 'c'.repeat(64) },
};
const set = { id: 'nlrc_appeal', name: 'NLRC appeal', checkedBy: [], sources: [] } as unknown as RuleSetFile;

describe('contentPackDocument', () => {
  it('names the sets of this publisher it would update', () => {
    const doc = contentPackDocument(entry, null, [set], 'c'.repeat(64), ['nlrc_appeal']);
    const note = doc.notes!.find((n) => n.includes('updates'));
    expect(note).toContain('nlrc_appeal');
    expect(note).toContain('another publisher’s, is never replaced');
  });

  it('never claims a set is left alone when it would be updated', () => {
    for (const updates of [[], ['nlrc_appeal']]) {
      const doc = contentPackDocument(entry, null, [set], 'c'.repeat(64), updates);
      expect(doc.notes!.join(' ')).not.toMatch(/already has under the same name is never replaced/);
    }
  });

  it('a different set of updates is a different document, so a stale consent is caught', () => {
    const a = contentPackDocument(entry, null, [set], 'c'.repeat(64), []);
    const b = contentPackDocument(entry, null, [set], 'c'.repeat(64), ['nlrc_appeal']);
    expect(JSON.stringify(a.notes)).not.toBe(JSON.stringify(b.notes));
  });
});
