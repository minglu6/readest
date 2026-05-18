/**
 * Unit tests for the generic `<Table />` — SGTP §8.2-8.4.
 *
 * Behavior covered:
 * - Renders thead with column titles and tbody with rendered cells.
 * - `rowKey` accepts a string key OR a function.
 * - Empty data renders the empty-state row with `emptyText`.
 * - `column.render` receives row + index and returns the rendered ReactNode.
 * - `column.align='center' | 'right'` controls cell text alignment.
 * - `column.fixed='right'` applies the sticky right positioning so the
 *   action column stays put when the table scrolls horizontally.
 * - Header bg `#F2F3F7`, text `#5D6879`, font 14px — matches SGTP §8.2.
 * - Body row hover bg `#F9F9FB`, text `#353D50`, font 14px — matches §8.3.
 *
 * Compile-time generic check: the test file uses a typed Book example so
 * that `column.render` receives the exact `Book` type — this is verified by
 * `pnpm lint` running `tsgo --noEmit`. If anyone widens the generic to
 * `unknown` the lint step fails.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import Table, { type ColumnDef } from '../../components/Table';

afterEach(() => {
  cleanup();
});

type Book = { id: string; title: string; author: string | null };

const sampleBooks: Book[] = [
  { id: 'b1', title: '深入理解计算机系统', author: 'Bryant' },
  { id: 'b2', title: 'Refactoring', author: null },
];

describe('<Table />', () => {
  it('renders a thead with column titles and a tbody row per record', () => {
    const columns: ColumnDef<Book>[] = [
      { key: 'title', title: '标题', render: (b) => b.title },
      { key: 'author', title: '作者', render: (b) => b.author ?? '—' },
    ];
    render(<Table<Book> columns={columns} dataSource={sampleBooks} rowKey='id' />);
    // thead
    expect(screen.getByText('标题').tagName).toBe('TH');
    expect(screen.getByText('作者').tagName).toBe('TH');
    // tbody
    expect(screen.getByText('深入理解计算机系统')).toBeTruthy();
    expect(screen.getByText('Refactoring')).toBeTruthy();
    expect(screen.getByText('—')).toBeTruthy();
  });

  it('accepts rowKey as a function', () => {
    const columns: ColumnDef<Book>[] = [{ key: 'title', title: '标题', render: (b) => b.title }];
    render(
      <Table<Book> columns={columns} dataSource={sampleBooks} rowKey={(b) => `row-${b.id}`} />,
    );
    expect(screen.getByText('深入理解计算机系统')).toBeTruthy();
  });

  it('renders an empty-state row when dataSource is empty', () => {
    const columns: ColumnDef<Book>[] = [{ key: 'title', title: '标题', render: (b) => b.title }];
    render(<Table<Book> columns={columns} dataSource={[]} rowKey='id' emptyText='暂无书目' />);
    expect(screen.getByText('暂无书目')).toBeTruthy();
  });

  it('applies SGTP §8.2 header chrome (bg #F2F3F7, h-11 == 44px, text #5D6879 14px)', () => {
    const columns: ColumnDef<Book>[] = [{ key: 'title', title: '标题', render: (b) => b.title }];
    render(<Table<Book> columns={columns} dataSource={sampleBooks} rowKey='id' />);
    const th = screen.getByText('标题');
    const tr = th.parentElement!;
    // Header row className lives on the <tr>.
    expect(tr.className).toContain('h-11');
    // Header bg is on the <tr> or <thead>; check both.
    const headBg = tr.className + ' ' + (th.parentElement?.parentElement?.className ?? '');
    expect(headBg).toMatch(/bg-table-head-background/);
    expect(th.className).toMatch(/text-\[#5D6879\]/);
    expect(th.className).toContain('text-body-sm');
  });

  it('applies SGTP §8.3 body chrome (h-[54px], hover #F9F9FB, text #353D50)', () => {
    const columns: ColumnDef<Book>[] = [{ key: 'title', title: '标题', render: (b) => b.title }];
    render(<Table<Book> columns={columns} dataSource={sampleBooks} rowKey='id' />);
    const text = screen.getByText('深入理解计算机系统');
    // text node is wrapped in a span inside a td.
    const td = text.closest('td')!;
    const tr = td.parentElement!;
    expect(tr.className).toMatch(/h-\[54px\]/);
    expect(tr.className).toMatch(/hover:bg-\[#F9F9FB\]/);
    expect(td.className).toMatch(/text-\[#353D50\]/);
    expect(td.className).toContain('text-body-sm');
  });

  it('respects column.align for cells (center / right)', () => {
    const columns: ColumnDef<Book>[] = [
      { key: 'title', title: '标题', render: (b) => b.title, align: 'center' },
      { key: 'author', title: '作者', render: (b) => b.author ?? '—', align: 'right' },
    ];
    render(<Table<Book> columns={columns} dataSource={sampleBooks} rowKey='id' />);
    const titleCell = screen.getByText('深入理解计算机系统').closest('td')!;
    expect(titleCell.className).toContain('text-center');
    const authorCell = screen.getByText('Bryant').closest('td')!;
    expect(authorCell.className).toContain('text-right');
  });

  it('applies sticky positioning to fixed="right" columns (action column)', () => {
    const columns: ColumnDef<Book>[] = [
      { key: 'title', title: '标题', render: (b) => b.title },
      {
        key: 'actions',
        title: '操作',
        fixed: 'right',
        render: () => <button type='button'>详情</button>,
      },
    ];
    render(<Table<Book> columns={columns} dataSource={sampleBooks} rowKey='id' />);
    const actionHeader = screen.getByText('操作');
    expect(actionHeader.className).toMatch(/sticky/);
    expect(actionHeader.className).toMatch(/right-0/);
    const detailButtons = screen.getAllByRole('button', { name: '详情' });
    const cell = detailButtons[0]!.closest('td')!;
    expect(cell.className).toMatch(/sticky/);
    expect(cell.className).toMatch(/right-0/);
  });

  it('clamps cell content to 3 lines per SGTP §8.3 (line-clamp-3)', () => {
    const columns: ColumnDef<Book>[] = [{ key: 'title', title: '标题', render: (b) => b.title }];
    render(<Table<Book> columns={columns} dataSource={sampleBooks} rowKey='id' />);
    const span = screen.getByText('深入理解计算机系统');
    // SGTP §8.3 — cells truncate at 3 lines. The component wraps render
    // output in a span with the line-clamp-3 utility.
    expect(span.className).toMatch(/line-clamp-3/);
  });
});
