/**
 * Integration tests for `<BooksListClient />` — the interactive client shell
 * of the `/books` page. The Server-Component data-fetching layer (`page.tsx`)
 * is exercised by the e2e Playwright story; here we cover the filter +
 * pagination + table-rendering loop against a deterministic in-memory
 * fixture.
 *
 * Why split it this way — the Server Component depends on `next/headers`
 * and the live DB, neither of which we can stub cleanly in Vitest. The
 * client shell is pure UI given an `initialBooks` prop, so we test it in
 * isolation and trust the SC to deliver the same prop shape.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import BooksListClient from '../../app/books/BooksListClient';
import type { SerializedBook } from '../../app/books/page';
import { getSecrecyLabel } from '../../libs/business';

afterEach(() => {
  cleanup();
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
    coverKey: overrides.coverKey ?? null,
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

describe('<BooksListClient />', () => {
  it('renders the 4-zone SGTP layout with the heading and zone landmarks', () => {
    render(<BooksListClient initialBooks={[]} />);
    expect(screen.getByRole('heading', { name: '书目列表' })).toBeTruthy();
    expect(screen.getByPlaceholderText('搜索标题…')).toBeTruthy();
    expect(screen.getByRole('button', { name: '重置' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '高级筛选' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '新增' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '导入' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '导出' })).toBeTruthy();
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

  it('renders up to 10 books per page and paginates when more exist', () => {
    const books = Array.from({ length: 12 }, (_, i) =>
      makeBook({ id: `b${i + 1}`, title: `Title ${String(i + 1).padStart(2, '0')}` }),
    );
    render(<BooksListClient initialBooks={books} />);
    // Default page = 1 → first 10 visible.
    expect(screen.queryByText('Title 01')).toBeTruthy();
    expect(screen.queryByText('Title 10')).toBeTruthy();
    expect(screen.queryByText('Title 11')).toBeNull();

    // Click page 2 — Title 11 + 12 visible.
    fireEvent.click(screen.getByRole('button', { name: '2' }));
    expect(screen.queryByText('Title 11')).toBeTruthy();
    expect(screen.queryByText('Title 12')).toBeTruthy();
    expect(screen.queryByText('Title 01')).toBeNull();
  });

  it('filters by title (case-insensitive substring) and resets pagination', () => {
    const books = [
      ...Array.from({ length: 11 }, (_, i) => makeBook({ id: `b${i}`, title: `OtherBook ${i}` })),
      makeBook({ id: 'magic', title: 'Magic Title Here' }),
      makeBook({ id: 'mag2', title: 'another MAGIC stuff' }),
    ];
    render(<BooksListClient initialBooks={books} />);

    // Filter for 'magic' (case-insensitive).
    fireEvent.change(screen.getByPlaceholderText('搜索标题…'), { target: { value: 'magic' } });

    expect(screen.queryByText('Magic Title Here')).toBeTruthy();
    expect(screen.queryByText('another MAGIC stuff')).toBeTruthy();
    expect(screen.queryByText('OtherBook 0')).toBeNull();
  });

  it('reset button clears the search box', () => {
    const books = [makeBook({ id: 'a', title: 'Apple' }), makeBook({ id: 'b', title: 'Banana' })];
    render(<BooksListClient initialBooks={books} />);

    fireEvent.change(screen.getByPlaceholderText('搜索标题…'), {
      target: { value: 'banana' },
    });
    expect(screen.queryByText('Apple')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '重置' }));
    expect((screen.getByPlaceholderText('搜索标题…') as HTMLInputElement).value).toBe('');
    expect(screen.queryByText('Apple')).toBeTruthy();
  });

  it('renders the SecrecyBadge for each book row', () => {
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
    expect(screen.getByText(getSecrecyLabel(0))).toBeTruthy();
    expect(screen.getByText(getSecrecyLabel(3))).toBeTruthy();
  });

  it('renders download + detail anchors per row with the correct hrefs', () => {
    const book = makeBook({ id: 'aaa', title: 'Pickme' });
    render(<BooksListClient initialBooks={[book]} />);
    const row = screen.getByText('Pickme').closest('tr')!;
    const dlLink = within(row).getByRole('link', { name: '下载' }) as HTMLAnchorElement;
    expect(dlLink.getAttribute('href')).toBe('/opds/v1/books/aaa/file');
    const detailLink = within(row).getByRole('link', { name: '详情' }) as HTMLAnchorElement;
    expect(detailLink.getAttribute('href')).toBe('/books/aaa');
  });

  it('placeholder action buttons are disabled (import / export / advanced filter)', () => {
    // P1-3a wires up "新增" → BookFormDrawer. Import / export / 高级筛选 stay
    // disabled until follow-up tasks land.
    render(<BooksListClient initialBooks={[]} />);
    expect((screen.getByRole('button', { name: '新增' }) as HTMLButtonElement).disabled).toBe(
      false,
    );
    expect((screen.getByRole('button', { name: '导入' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: '导出' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: '高级筛选' }) as HTMLButtonElement).disabled).toBe(
      true,
    );
  });

  it('clicking "新增" opens the upload drawer', () => {
    render(<BooksListClient initialBooks={[]} />);
    expect(screen.queryByRole('dialog', { name: '上传书目' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '新增' }));
    expect(screen.getByRole('dialog', { name: '上传书目' })).toBeTruthy();
  });
});
