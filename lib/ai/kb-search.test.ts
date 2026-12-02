import { describe, it, expect, vi, beforeEach } from 'vitest';
import { isAppInstalled } from '@/lib/apps/gate';
import { searchEmbeddingsByType } from '@/lib/ai/embeddings';
import { getServiceDbForFirm } from '@/lib/tenancy/service-db';
import { semanticKbSearch } from './kb-search';

vi.mock('@/lib/apps/gate', () => ({ isAppInstalled: vi.fn() }));
vi.mock('@/lib/ai/embeddings', () => ({ searchEmbeddingsByType: vi.fn() }));
vi.mock('@/lib/tenancy/service-db', () => ({ getServiceDbForFirm: vi.fn() }));

const installed = vi.mocked(isAppInstalled);
const search = vi.mocked(searchEmbeddingsByType);
const db = vi.mocked(getServiceDbForFirm);

const FIRM = '00000000-0000-4000-8000-00000000000a';
const PAGE = { id: 7, slug: 'p', kind: 'doctrine', title: 'Doctrine', summary: 's', status: 'published' };

function stubPages() {
  const chain = {
    select: () => chain,
    in: (column: string) => (column === 'status' ? Promise.resolve({ data: [PAGE] }) : chain),
  };
  db.mockReturnValue({ from: () => chain } as never);
}

describe('semanticKbSearch', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    search.mockResolvedValue([
      { source_id: '7', similarity: 0.9, chunk_text: 'text' },
    ] as Awaited<ReturnType<typeof searchEmbeddingsByType>>);
    stubPages();
  });

  it('returns nothing, and embeds nothing, when the firm removed the Library', async () => {
    installed.mockResolvedValue(false);
    expect(await semanticKbSearch('q', { firmId: FIRM })).toEqual([]);
    expect(installed).toHaveBeenCalledWith(FIRM, 'library');
    expect(search).not.toHaveBeenCalled();
    expect(db).not.toHaveBeenCalled();
  });

  it('returns the pages when the Library is installed', async () => {
    installed.mockResolvedValue(true);
    const hits = await semanticKbSearch('q', { firmId: FIRM });
    expect(hits.map((h) => h.id)).toEqual([7]);
  });
});
