/**
 * SGTP §8 standard data table.
 *
 * Spec: `.trellis/spec/readest-admin/frontend/tables.md`.
 *
 * Generic over the row type so consumers get full type inference inside
 * `column.render`:
 *
 *   const columns: ColumnDef<BookWithMetadata>[] = [
 *     { key: 'title', title: '标题', render: (b) => b.title },
 *     // ^ b is BookWithMetadata here, not `any`
 *     ...
 *   ];
 *
 * Visual chrome (locked to SGTP §8.2-8.4):
 *
 * - Single-row header height 44px (`h-11`), bg `#F2F3F7`
 *   (`bg-table-head-background`), text `#5D6879` (arbitrary value because
 *   it's not in the brand token table), 14px body-sm.
 * - Single-line row height 54px (`h-[54px]`), default bg `surface`
 *   (`#FFFFFF`), hover bg `#F9F9FB`, text `#353D50`, 14px body-sm.
 * - Cell content clamps to 3 lines per §8.3 — we wrap text in a
 *   `line-clamp-3` span so multi-line content truncates with `…`.
 * - `column.fixed='right'` uses CSS `position: sticky; right: 0` plus a left
 *   shadow line via `border-left` to visually separate the action column.
 *
 * Out-of-scope for P1-3 (deferred per `tables.md` §8.9):
 *
 * - Empty / loading / error states beyond the `emptyText` row.
 * - Column drag-to-resize.
 * - Per-column sort / filter dropdowns.
 */
import type { ReactNode } from 'react';

export type ColumnAlign = 'left' | 'center' | 'right';
export type ColumnFixed = 'left' | 'right';

export interface ColumnDef<T> {
  key: string;
  title: ReactNode;
  /**
   * Either a render function returning a ReactNode, or omitted to fall back
   * to `row[key]` (string-key path).
   */
  render?: (row: T, index: number) => ReactNode;
  width?: number | string;
  align?: ColumnAlign;
  fixed?: ColumnFixed;
}

export interface TableProps<T> {
  columns: ColumnDef<T>[];
  dataSource: T[];
  rowKey: keyof T | ((row: T) => string);
  /** Message shown when `dataSource` is empty. Defaults to `暂无数据`. */
  emptyText?: ReactNode;
  className?: string;
}

function alignClass(align?: ColumnAlign): string {
  switch (align) {
    case 'center':
      return 'text-center';
    case 'right':
      return 'text-right';
    default:
      return 'text-left';
  }
}

function fixedClass(fixed?: ColumnFixed): string {
  if (fixed === 'right') {
    // Sticky right edge — the surface bg keeps the column readable when the
    // table scrolls underneath it. `border-l` mimics the SGTP screenshot
    // separator without inventing a new color.
    return 'sticky right-0 z-10 bg-surface border-l border-border-light';
  }
  if (fixed === 'left') {
    return 'sticky left-0 z-10 bg-surface border-r border-border-light';
  }
  return '';
}

function getRowKey<T>(rowKey: TableProps<T>['rowKey'], row: T, index: number): string {
  if (typeof rowKey === 'function') return rowKey(row);
  const value = row[rowKey];
  if (typeof value === 'string' || typeof value === 'number') return String(value);
  return String(index);
}

export default function Table<T>({
  columns,
  dataSource,
  rowKey,
  emptyText = '暂无数据',
  className,
}: TableProps<T>) {
  const isEmpty = dataSource.length === 0;
  const containerClasses = ['w-full overflow-x-auto', className].filter(Boolean).join(' ');

  return (
    <div className={containerClasses}>
      <table className='min-w-full border-collapse'>
        <thead className='bg-table-head-background'>
          <tr className='bg-table-head-background h-11'>
            {columns.map((col) => (
              <th
                key={col.key}
                style={col.width !== undefined ? { width: col.width } : undefined}
                className={[
                  'border-border border-b',
                  'px-3 py-0',
                  'text-body-sm font-medium text-[#5D6879]',
                  alignClass(col.align),
                  fixedClass(col.fixed),
                  // Sticky headers reuse the table-head-background.
                  col.fixed ? 'bg-table-head-background' : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
              >
                {col.title}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {isEmpty ? (
            <tr>
              <td
                colSpan={Math.max(columns.length, 1)}
                className='text-body-sm h-[54px] px-3 text-center text-[#5D6879]'
              >
                {emptyText}
              </td>
            </tr>
          ) : (
            dataSource.map((row, idx) => (
              <tr
                key={getRowKey(rowKey, row, idx)}
                className='bg-surface border-border-light h-[54px] border-b hover:bg-[#F9F9FB]'
              >
                {columns.map((col) => {
                  const fallback =
                    typeof col.render !== 'function'
                      ? ((row as unknown as Record<string, ReactNode>)[col.key] ?? null)
                      : null;
                  const content = col.render ? col.render(row, idx) : fallback;
                  return (
                    <td
                      key={col.key}
                      className={[
                        'px-3 py-0',
                        'text-body-sm text-[#353D50]',
                        'align-middle',
                        alignClass(col.align),
                        fixedClass(col.fixed),
                      ]
                        .filter(Boolean)
                        .join(' ')}
                    >
                      <span className='line-clamp-3 break-all'>{content}</span>
                    </td>
                  );
                })}
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}
