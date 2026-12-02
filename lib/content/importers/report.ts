/** What one importer did to one firm, for the created/updated/unchanged/refused table. */
export interface ImportReport {
  /** "Rule sets", "Labor Code", "Rules of Court". */
  target: string;
  created: number;
  updated: number;
  unchanged: number;
  /** Ids the importer would not touch, with why. */
  refused: string[];
  /** In the firm's database but not in the files: reported, never deleted. */
  leftAlone: string[];
  embedded: number;
}

export interface ImportOptions {
  /** Read and compare, write nothing. */
  dryRun: boolean;
  /**
   * Embed new or changed text for Search. The caller decides from the firm's
   * `ai_search` consent: embedding sends the text to Voyage and keeps a copy.
   */
  embed: boolean;
  log?: (message: string) => void;
}

export function emptyReport(target: string): ImportReport {
  return { target, created: 0, updated: 0, unchanged: 0, refused: [], leftAlone: [], embedded: 0 };
}

const EMBED_CONCURRENCY = 4;

/** Run `fn` over `items`, a few at a time. */
export async function inBatches<T>(items: readonly T[], fn: (item: T) => Promise<void>): Promise<void> {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(EMBED_CONCURRENCY, items.length) }, async () => {
    while (i < items.length) await fn(items[i++]);
  }));
}

export function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
