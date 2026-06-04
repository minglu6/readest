/**
 * Integration tests for `<BooksListClient />` — the interactive client shell
 * of the `/books` page (redesigned as a card grid + 书单 chip bar + automatic
 * cover backfill).
 *
 * The Server-Component data-fetching layer (`page.tsx`) is exercised by the e2e
 * Playwright story; here we cover the card rendering + chip filtering + bulk
 * select + auto-backfill loop against a deterministic in-memory fixture.
 *
 * Why split it this way — the Server Component depends on `next/headers` and
 * the live DB, neither of which we can stub cleanly in Vitest. The client shell
 * is pure UI given an `initialBooks` prop, so we test it in isolation and trust
 * the SC to deliver the same prop shape.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import BooksListClient from '../../app/books/BooksListClient';
import type { SerializedBook, SerializedCollection } from '../../app/books/page';
import { COLLECTION_LABELS, getSecrecyLabel } from '../../libs/business';

// Mock the cover extractor so the automatic backfill is deterministic — the
// real `extractCoverWithTimeout` would dynamically import pdfjs and try to
// render a PDF page under jsdom.
const extractCoverWithTimeoutMock = vi.fn();
vi.mock('../../libs/coverExtract', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../libs/coverExtract')>();
  return {
    ...actual,
    extractCoverWithTimeout: (...args: unknown[]) => extractCoverWithTimeoutMock(...args),
  };
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  extractCoverWithTimeoutMock.mockReset();
});

beforeEach(() => {
  // Default: no covers to backfill triggers no network. Tests that exercise the
  // backfill provide books WITHOUT a cover and stub fetch explicitly.
  extractCoverWithTimeoutMock.mockResolvedValue(null);
});

function makeBook(overrides: Partial<SerializedBook> & { id: string }): SerializedBook {
  return {
    id: overrides.id,
    hash: overrides.hash ?? `hash-${overrides.id}`,
    title: overrides.title ?? `Book ${overrides.id}`,
    author: overrides.author ?? null,
    format: overrides.format ?? 'PDF',
    fileSize: overrides.fileSize ?? 1024,
    fileKey: overrides.fileKey ?? `books/raw/${overrides.id}.pdf`,
    // Default to a cover so the auto-backfill effect stays inert unless a test
    // opts in by passing `coverKey: null`.
    coverKey:
      overrides.coverKey === undefined ? `books/cover/${overrides.id}.jpg` : overrides.coverKey,
    coverUrl: overrides.coverUrl,
    uploadedAt: overrides.uploadedAt ?? '2026-05-18T00:00:00.000Z',
    metadata: overrides.metadata ?? {
      bookId: overrides.id,
      category: null,
      departments: null,
      secrecyLevel: 0,
      requiredRoles: null,
      description: null,
      publishedAt: null,
    },
  };
}

describe('<BooksListClient /> card grid', () => {
  it('renders the heading + core filter / action landmarks', () => {
    render(<BooksListClient initialBooks={[]} canManageBooks />);
    expect(screen.getByRole('heading', { name: '书目列表' })).toBeTruthy();
    expect(screen.getByPlaceholderText('搜索标题…')).toBeTruthy();
    expect(screen.getByRole('button', { name: '重置' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '新增' })).toBeTruthy();
    // Chip-bar "+ 新建书单" entry replaces the old sidebar button.
    expect(screen.getByRole('button', { name: /新建书单/ })).toBeTruthy();
  });

  it('shows the empty-state message when there are no books', () => {
    render(<BooksListClient initialBooks={[]} />);
    expect(screen.getByText('暂无书目')).toBeTruthy();
  });

  it('shows the "no match" empty state when search returns 0 hits', () => {
    const books = [makeBook({ id: 'a', title: 'Apple' })];
    render(<BooksListClient initialBooks={books} />);
    fireEvent.change(screen.getByPlaceholderText('搜索标题…'), {
      target: { value: 'zzz-no-match' },
    });
    expect(screen.getByText('未找到匹配书目')).toBeTruthy();
  });

  it('renders a card per book with its title', () => {
    const book = makeBook({ id: 'aaa', title: 'Pickme', author: '某作者' });
    render(<BooksListClient initialBooks={[book]} />);
    expect(screen.getByRole('heading', { name: 'Pickme', level: 3 })).toBeTruthy();
    expect(screen.getByText('某作者')).toBeTruthy();
  });

  it('renders the cover image when coverUrl is present', () => {
    const book = makeBook({ id: 'a', title: 'WithCover', coverUrl: 'https://minio/cover.jpg' });
    render(<BooksListClient initialBooks={[book]} />);
    const img = screen.getByAltText('WithCover 封面') as HTMLImageElement;
    expect(img.getAttribute('src')).toBe('https://minio/cover.jpg');
  });

  it('renders the placeholder when there is no cover url', () => {
    const book = makeBook({ id: 'a', title: 'NoCover', coverUrl: null });
    render(<BooksListClient initialBooks={[book]} />);
    expect(screen.getByText('封面占位')).toBeTruthy();
  });

  it('shows the secrecy corner badge only for non-公开 books', () => {
    // WeChat-Reading-style cards keep the resting tile clean: 公开 (level 0)
    // hides the badge entirely; only elevated levels (>0) show a corner badge.
    const books = [
      makeBook({
        id: 'a',
        title: 'Public',
        metadata: {
          bookId: 'a',
          category: null,
          departments: null,
          secrecyLevel: 0,
          requiredRoles: null,
          description: null,
          publishedAt: null,
        },
      }),
      makeBook({
        id: 'b',
        title: 'Core',
        metadata: {
          bookId: 'b',
          category: null,
          departments: null,
          secrecyLevel: 3,
          requiredRoles: null,
          description: null,
          publishedAt: null,
        },
      }),
    ];
    render(<BooksListClient initialBooks={books} />);
    // 公开 (level 0) no longer renders a badge — keeps the card clean.
    expect(screen.queryByText(getSecrecyLabel(0))).toBeNull();
    // 核心 (level 3) still gets its corner badge.
    expect(screen.getByText(getSecrecyLabel(3))).toBeTruthy();
  });

  it('paginates at 40 per page', () => {
    const books = Array.from({ length: 42 }, (_, i) =>
      makeBook({ id: `b${i + 1}`, title: `Title ${String(i + 1).padStart(2, '0')}` }),
    );
    render(<BooksListClient initialBooks={books} />);
    expect(screen.queryByText('Title 01')).toBeTruthy();
    expect(screen.queryByText('Title 40')).toBeTruthy();
    expect(screen.queryByText('Title 41')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: '2' }));
    expect(screen.queryByText('Title 41')).toBeTruthy();
    expect(screen.queryByText('Title 42')).toBeTruthy();
    expect(screen.queryByText('Title 01')).toBeNull();
  });

  it('filters by title (case-insensitive substring)', () => {
    const books = [
      makeBook({ id: 'magic', title: 'Magic Title Here' }),
      makeBook({ id: 'mag2', title: 'another MAGIC stuff' }),
      makeBook({ id: 'x', title: 'OtherBook' }),
    ];
    render(<BooksListClient initialBooks={books} />);
    fireEvent.change(screen.getByPlaceholderText('搜索标题…'), { target: { value: 'magic' } });
    expect(screen.queryByText('Magic Title Here')).toBeTruthy();
    expect(screen.queryByText('another MAGIC stuff')).toBeTruthy();
    expect(screen.queryByText('OtherBook')).toBeNull();
  });

  it('reset button clears the search box', () => {
    const books = [makeBook({ id: 'a', title: 'Apple' }), makeBook({ id: 'b', title: 'Banana' })];
    render(<BooksListClient initialBooks={books} />);
    fireEvent.change(screen.getByPlaceholderText('搜索标题…'), { target: { value: 'banana' } });
    expect(screen.queryByText('Apple')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '重置' }));
    expect((screen.getByPlaceholderText('搜索标题…') as HTMLInputElement).value).toBe('');
    expect(screen.queryByText('Apple')).toBeTruthy();
  });

  it('exposes 详情 + 下载 links inside a card action menu', () => {
    const book = makeBook({ id: 'aaa', title: 'Pickme' });
    render(<BooksListClient initialBooks={[book]} />);
    // Open the ⋯ menu on the card.
    fireEvent.click(screen.getByRole('button', { name: 'Pickme 操作' }));
    const detail = screen.getByRole('menuitem', { name: '详情' }) as HTMLAnchorElement;
    expect(detail.getAttribute('href')).toBe('/books/aaa');
    const download = screen.getByRole('menuitem', { name: '下载' }) as HTMLAnchorElement;
    expect(download.getAttribute('href')).toBe('/opds/v1/books/aaa/file');
  });

  it('clicking "新增" opens the upload drawer', () => {
    render(<BooksListClient initialBooks={[]} canManageBooks />);
    expect(screen.queryByRole('dialog', { name: '上传书目' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '新增' }));
    expect(screen.getByRole('dialog', { name: '上传书目' })).toBeTruthy();
  });

  it('opens the edit drawer from a card menu', () => {
    const book = makeBook({ id: 'aaa', title: 'Pickme', author: '某作者' });
    render(<BooksListClient initialBooks={[book]} canManageBooks />);
    fireEvent.click(screen.getByRole('button', { name: 'Pickme 操作' }));
    fireEvent.click(screen.getByRole('menuitem', { name: '编辑' }));
    expect(screen.getByRole('dialog', { name: '编辑书目' })).toBeTruthy();
  });

  it('does NOT render a 生成封面 button anymore', () => {
    const book = makeBook({ id: 'a', title: 'X', coverKey: null });
    render(<BooksListClient initialBooks={[book]} />);
    expect(screen.queryByRole('button', { name: /生成封面/ })).toBeNull();
  });
});

describe('<BooksListClient /> role gating (CURATOR vs SUPER_ADMIN)', () => {
  const collections: SerializedCollection[] = [
    { id: 'c1', name: '曹老师书单', description: null, isFeatured: false, bookCount: 1 },
  ];

  it('CURATOR (canManageBooks=false): hides 新增 + card 编辑, keeps curation actions', () => {
    const book = makeBook({ id: 'aaa', title: 'Pickme' });
    render(
      <BooksListClient
        initialBooks={[book]}
        initialCollections={collections}
        collectionIdsByBook={{ aaa: ['c1'] }}
        canManageBooks={false}
      />,
    );

    // Book-write actions are gone — no 新增 (upload) button.
    expect(screen.queryByRole('button', { name: '新增' })).toBeNull();

    // Card ⋯ menu: no 编辑 (book-write), but 详情/下载/加入书单 (read + curation) stay.
    fireEvent.click(screen.getByRole('button', { name: 'Pickme 操作' }));
    expect(screen.queryByRole('menuitem', { name: '编辑' })).toBeNull();
    expect(screen.getByRole('menuitem', { name: '详情' })).toBeTruthy();
    expect(screen.getByRole('menuitem', { name: '下载' })).toBeTruthy();
    expect(screen.getByRole('menuitem', { name: '加入书单' })).toBeTruthy();

    // Curation actions remain available to the CURATOR.
    expect(screen.getByRole('button', { name: /新建书单/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /曹老师书单/ })).toBeTruthy();
    // The 策展模式 scope hint is surfaced for the CURATOR.
    expect(screen.getByText(COLLECTION_LABELS.curatorModeHint)).toBeTruthy();
  });

  it('CURATOR still gets the bulk 加入书单 action after selecting a card', () => {
    const book = makeBook({ id: 'aaa', title: 'Pickme' });
    render(
      <BooksListClient
        initialBooks={[book]}
        initialCollections={collections}
        canManageBooks={false}
      />,
    );
    fireEvent.click(screen.getByLabelText('选择 Pickme'));
    expect(screen.getByText('已选 1')).toBeTruthy();
    expect(screen.getByRole('button', { name: '加入书单' })).toBeTruthy();
  });

  it('SUPER_ADMIN (canManageBooks=true): 新增 + card 编辑 are present (regression)', () => {
    const book = makeBook({ id: 'aaa', title: 'Pickme' });
    render(
      <BooksListClient
        initialBooks={[book]}
        initialCollections={collections}
        collectionIdsByBook={{ aaa: ['c1'] }}
        canManageBooks
      />,
    );

    // Both book-write affordances are present.
    expect(screen.getByRole('button', { name: '新增' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Pickme 操作' }));
    expect(screen.getByRole('menuitem', { name: '编辑' })).toBeTruthy();

    // Curation actions present too, and no 策展模式 hint for SUPER_ADMIN.
    expect(screen.getByRole('button', { name: /新建书单/ })).toBeTruthy();
    expect(screen.queryByText(COLLECTION_LABELS.curatorModeHint)).toBeNull();
  });
});

describe('<BooksListClient /> 书单 chip bar (Epic B)', () => {
  const collections: SerializedCollection[] = [
    { id: 'c1', name: '曹老师书单', description: null, isFeatured: false, bookCount: 1 },
    { id: 'c2', name: '推荐', description: null, isFeatured: true, bookCount: 0 },
  ];

  it('renders 全部 / 未分组 / per-collection chips', () => {
    const books = [makeBook({ id: 'a', title: 'Grouped' }), makeBook({ id: 'b', title: 'Lonely' })];
    render(
      <BooksListClient
        initialBooks={books}
        initialCollections={collections}
        collectionIdsByBook={{ a: ['c1'] }}
      />,
    );
    expect(screen.getByRole('button', { name: /全部/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /未分组/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /曹老师书单/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /推荐/ })).toBeTruthy();
  });

  it('filters the grid to the selected collection', () => {
    const books = [makeBook({ id: 'a', title: 'Grouped' }), makeBook({ id: 'b', title: 'Lonely' })];
    render(
      <BooksListClient
        initialBooks={books}
        initialCollections={collections}
        collectionIdsByBook={{ a: ['c1'] }}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: /曹老师书单/ }));
    expect(screen.queryByText('Grouped')).toBeTruthy();
    expect(screen.queryByText('Lonely')).toBeNull();
  });

  it('未分组 shows only books with no collection membership', () => {
    const books = [makeBook({ id: 'a', title: 'Grouped' }), makeBook({ id: 'b', title: 'Lonely' })];
    render(
      <BooksListClient
        initialBooks={books}
        initialCollections={collections}
        collectionIdsByBook={{ a: ['c1'] }}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: /未分组/ }));
    expect(screen.queryByText('Lonely')).toBeTruthy();
    expect(screen.queryByText('Grouped')).toBeNull();
  });

  it("renders the book's 书单 chips on its card", () => {
    const book = makeBook({ id: 'a', title: 'Grouped' });
    render(
      <BooksListClient
        initialBooks={[book]}
        initialCollections={collections}
        collectionIdsByBook={{ a: ['c1', 'c2'] }}
      />,
    );
    const card = screen.getByRole('heading', { name: 'Grouped', level: 3 }).closest('article')!;
    expect(within(card).getByText('曹老师书单')).toBeTruthy();
    expect(within(card).getByText('推荐')).toBeTruthy();
  });

  it('opens the new-collection drawer from the chip bar', () => {
    render(<BooksListClient initialBooks={[]} initialCollections={collections} />);
    expect(screen.queryByRole('dialog', { name: '新建书单' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /新建书单/ }));
    expect(screen.getByRole('dialog', { name: '新建书单' })).toBeTruthy();
  });

  it('shows 编辑书单 / 删除书单 only when a concrete collection is active', () => {
    render(<BooksListClient initialBooks={[]} initialCollections={collections} />);
    expect(screen.queryByRole('button', { name: '编辑书单' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /曹老师书单/ }));
    expect(screen.getByRole('button', { name: '编辑书单' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '删除书单' })).toBeTruthy();
  });
});

describe('<BooksListClient /> bulk select + bar', () => {
  const collections: SerializedCollection[] = [
    { id: 'c1', name: '推荐', description: null, isFeatured: true, bookCount: 0 },
  ];

  it('shows the bulk bar with "加入书单" once a card is selected', () => {
    const book = makeBook({ id: 'a', title: 'Grouped' });
    render(
      <BooksListClient
        initialBooks={[book]}
        initialCollections={collections}
        collectionIdsByBook={{}}
      />,
    );
    // No bulk bar before selection.
    expect(screen.queryByText(/已选/)).toBeNull();
    fireEvent.click(screen.getByLabelText('选择 Grouped'));
    expect(screen.getByText('已选 1')).toBeTruthy();
    expect(screen.getByRole('button', { name: '加入书单' })).toBeTruthy();
  });

  it('清除选择 empties the selection and hides the bar', () => {
    const book = makeBook({ id: 'a', title: 'Grouped' });
    render(<BooksListClient initialBooks={[book]} initialCollections={collections} />);
    fireEvent.click(screen.getByLabelText('选择 Grouped'));
    expect(screen.getByText('已选 1')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '清除选择' }));
    expect(screen.queryByText(/已选/)).toBeNull();
  });

  it('a card "加入书单" shortcut opens the drawer scoped to that book', () => {
    const book = makeBook({ id: 'a', title: 'Grouped' });
    render(<BooksListClient initialBooks={[book]} initialCollections={collections} />);
    fireEvent.click(screen.getByRole('button', { name: 'Grouped 操作' }));
    fireEvent.click(screen.getByRole('menuitem', { name: '加入书单' }));
    expect(screen.getByRole('dialog', { name: '加入书单' })).toBeTruthy();
    expect(screen.getByText('已选 1 本书。')).toBeTruthy();
  });
});

describe('<BooksListClient /> automatic cover backfill', () => {
  it('backfills covers for cover-less books on mount, and does not retry attempted ones', async () => {
    const cover = new Blob(['img'], { type: 'image/jpeg' });
    extractCoverWithTimeoutMock.mockResolvedValue(cover);

    const fetchSpy = vi.fn(async (url: string) => ({
      ok: true,
      status: 200,
      blob: async () => new Blob(['raw'], { type: 'application/pdf' }),
      json: async () => ({}),
      url,
    }));
    vi.stubGlobal('fetch', fetchSpy);

    const book = makeBook({ id: 'a', title: 'NoCover', coverKey: null, fileSize: 1000 });
    render(<BooksListClient initialBooks={[book]} />);

    // The raw fetch + cover POST both fire for the cover-less book.
    await waitFor(() =>
      expect(fetchSpy.mock.calls.some(([u]) => String(u) === '/api/admin/books/a/raw')).toBe(true),
    );
    await waitFor(() =>
      expect(fetchSpy.mock.calls.some(([u]) => String(u) === '/api/admin/books/a/cover')).toBe(
        true,
      ),
    );

    const rawCallsAfter = fetchSpy.mock.calls.filter(([u]) => String(u).endsWith('/raw')).length;

    // A re-render with the same cover-less book must NOT re-attempt it (the
    // attempted-id guard prevents the infinite-retry loop).
    await act(async () => {
      // Allow any queued microtasks/refresh to settle.
      await Promise.resolve();
    });
    expect(fetchSpy.mock.calls.filter(([u]) => String(u).endsWith('/raw')).length).toBe(
      rawCallsAfter,
    );
  });

  it('does not touch the network when every book already has a cover', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const book = makeBook({ id: 'a', title: 'HasCover' }); // coverKey defaults present
    render(<BooksListClient initialBooks={[book]} />);
    await act(async () => {
      await Promise.resolve();
    });
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
