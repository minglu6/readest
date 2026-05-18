/**
 * SGTP §8.7 pagination atom.
 *
 * Spec: `.trellis/spec/readest-admin/frontend/tables.md` §8.7.
 *
 * Behavior:
 *
 * - Right-bottom alignment is the responsibility of the container; this
 *   component aligns its own content to the right via `justify-end`.
 * - Default page size = 10 (caller-controlled but the SGTP default).
 * - Renders Prev / page-number buttons (1-indexed) / Next + a jump-to input.
 * - On the first page, Prev is disabled; on the last page, Next is disabled.
 * - When `total <= 0` the component renders **nothing** — the consumer is
 *   expected to render an empty-state in the table area instead.
 * - The jump input uses the same `<Input />` atom (small size) — but we don't
 *   require it visually here because the SGTP spec only specifies "jump to
 *   page N" semantically. We use a plain `<input>` with the same Tailwind
 *   chrome as `<Input />` to keep the layout compact (28px tall).
 *
 * SGTP §8.7 also calls out "default page size 10" — that's the *caller's*
 * default. The component itself only renders.
 */
import { useState, type KeyboardEvent } from 'react';

export interface PaginationProps {
  current: number;
  total: number;
  pageSize: number;
  onChange: (page: number) => void;
  /** Optional separate handler for "jump to page". Defaults to `onChange`. */
  onJump?: (page: number) => void;
  className?: string;
}

// Display window: a handful of pages around the current one.
const PAGE_WINDOW_RADIUS = 2;

function buildPageList(current: number, totalPages: number): number[] {
  const start = Math.max(1, current - PAGE_WINDOW_RADIUS);
  const end = Math.min(totalPages, current + PAGE_WINDOW_RADIUS);
  const out: number[] = [];
  for (let p = start; p <= end; p++) out.push(p);
  return out;
}

// SGTP-aligned button chrome — small 28px tall buttons with the outlined-
// secondary palette. We hand-roll the classes (rather than reusing
// `<Button />`) because Button only ships the medium size and the
// pagination uses small + icon-only style.
const navButtonClasses = [
  'inline-flex items-center justify-center',
  'h-7 min-w-7 rounded-sm',
  'border border-border bg-surface text-text-primary',
  'text-body-sm px-2',
  'hover:bg-[#F9F9FB]',
  'active:bg-[#F2F3F7]',
  'disabled:bg-[#F1F2F4] disabled:text-text-disabled-light disabled:cursor-not-allowed',
].join(' ');

const pageButtonBase = [
  'inline-flex items-center justify-center',
  'h-7 min-w-7 rounded-sm',
  'text-body-sm px-2',
  'border',
].join(' ');

const pageButtonUnselected = [
  'border-border bg-surface text-text-primary',
  'hover:bg-[#F9F9FB]',
  'active:bg-[#F2F3F7]',
].join(' ');

// Selected page — uses the SGTP filled-primary palette (no shadow!).
const pageButtonSelected = ['border-primary bg-primary text-surface', 'cursor-default'].join(' ');

// Jump input — 28px tall, 4px radius, same focus ring rule as `<Input />`.
const jumpInputClasses = [
  'h-7 w-14 rounded-sm border border-border bg-surface',
  'px-2 text-body-sm text-text-primary',
  'outline-none',
  'placeholder:text-text-tip',
  'hover:border-[#FFC28C]',
  'focus:border-primary',
  'focus:shadow-[0_0_0_3px_#FFF1E5]',
].join(' ');

export default function Pagination({
  current,
  total,
  pageSize,
  onChange,
  onJump,
  className,
}: PaginationProps) {
  const [jumpValue, setJumpValue] = useState('');

  if (total <= 0 || pageSize <= 0) return null;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  const safeCurrent = Math.min(Math.max(1, current), totalPages);
  const pages = buildPageList(safeCurrent, totalPages);
  const handleJump = onJump ?? onChange;

  const onJumpKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter') return;
    const parsed = Number(jumpValue);
    if (!Number.isFinite(parsed) || !Number.isInteger(parsed)) return;
    if (parsed < 1 || parsed > totalPages) return;
    handleJump(parsed);
    setJumpValue('');
  };

  return (
    <div className={['flex items-center justify-end gap-1', className].filter(Boolean).join(' ')}>
      <span className='text-caption text-text-secondary'>共 {total} 条</span>
      <button
        type='button'
        className={navButtonClasses}
        disabled={safeCurrent <= 1}
        onClick={() => onChange(safeCurrent - 1)}
        aria-label='上一页'
      >
        上一页
      </button>
      {pages.map((p) => {
        const selected = p === safeCurrent;
        return (
          <button
            key={p}
            type='button'
            className={`${pageButtonBase} ${selected ? pageButtonSelected : pageButtonUnselected}`}
            onClick={() => !selected && onChange(p)}
            aria-current={selected ? 'page' : undefined}
          >
            {p}
          </button>
        );
      })}
      <button
        type='button'
        className={navButtonClasses}
        disabled={safeCurrent >= totalPages}
        onClick={() => onChange(safeCurrent + 1)}
        aria-label='下一页'
      >
        下一页
      </button>
      <span className='text-caption text-text-secondary ml-2'>跳至</span>
      <input
        type='text'
        inputMode='numeric'
        value={jumpValue}
        onChange={(e) => setJumpValue(e.target.value)}
        onKeyDown={onJumpKeyDown}
        className={jumpInputClasses}
        aria-label='跳页输入'
      />
      <span className='text-caption text-text-secondary'>页</span>
    </div>
  );
}
