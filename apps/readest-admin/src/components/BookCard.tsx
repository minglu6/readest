'use client';
/**
 * `<BookCard />` — a single book tile in the admin books grid, restyled to the
 * dense, cover-first WeChat-Reading (微读) shelf look.
 *
 * The cover is the visual subject (3:4, light book-spine shadow). Below it sits
 * only the title (≤2 lines) + author (1 line, muted) — no permanent meta row.
 * Admin chrome stays out of the way until you reach for it:
 *   - The multi-select checkbox (top-left) and the `⋯` action menu (top-right)
 *     are **hover-revealed** (the checkbox also stays visible while selected).
 *   - Secrecy is a **tiny corner badge** shown only for non-公开 books
 *     (`secrecyLevel > 0`); public books stay clean.
 *   - 书单 membership floats up as a small chip row over the cover bottom **on
 *     hover** only, so the resting card stays uncluttered.
 *
 * Visual contract: SGTP tokens drive the structural colors. The "bookshelf"
 * texture (a soft cover shadow here) is the only place we allow a sliver of
 * custom color — the card is treated as an atomic visual component, kept
 * deliberately light. Chinese labels come from `libs/business.ts`.
 */
import { useEffect, useId, useRef, useState } from 'react';
import { COLLECTION_LABELS, type SecrecyLevel } from '@/libs/business';
import SecrecyBadge from './SecrecyBadge';
import { DetailIcon, DownloadIcon, EditIcon, MoreIcon, PlusIcon } from './icons';

/** The collection chips a card can render — id + name + featured flag. */
export interface BookCardCollection {
  id: string;
  name: string;
  isFeatured: boolean;
}

export interface BookCardProps {
  id: string;
  title: string;
  author?: string | null;
  format: string;
  fileSize: number;
  secrecyLevel: SecrecyLevel;
  coverUrl?: string | null;
  /** 书单 this book belongs to (already resolved id → name). */
  collections: BookCardCollection[];
  selected: boolean;
  /**
   * May the viewer run book-write actions? When `false` (a CURATOR) the 编辑
   * menu item is hidden — editing书目 metadata is SUPER_ADMIN-only on the API,
   * so we never offer a button that would 403. 详情/下载/加入书单 stay regardless
   * (read + curation). Defaults to `false` so the card fails closed.
   */
  canManageBooks?: boolean;
  /** Admin OCR publish gate — shown as a small cover badge. */
  ocrStatus?: string | null;
  onOcrRetry?: () => void;
  onOcrBypass?: () => void;
  onToggleSelect: () => void;
  /** Open the edit drawer for this book (incl. 书单 membership). */
  onEdit: () => void;
  /** Open the "加入书单" drawer scoped to just this book. */
  onAddToCollection: () => void;
}

export default function BookCard({
  id,
  title,
  author,
  secrecyLevel,
  coverUrl,
  collections,
  selected,
  canManageBooks = false,
  ocrStatus = null,
  onOcrRetry,
  onOcrBypass,
  onToggleSelect,
  onEdit,
  onAddToCollection,
}: BookCardProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const checkboxId = useId();

  // Close the action menu on an outside click / Escape so it behaves like a
  // real popover without a native confirm/alert.
  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [menuOpen]);

  // Secrecy is shown only for non-公开 books (level > 0). Public stays clean.
  const showSecrecy = secrecyLevel > 0;
  const ocrLabel =
    ocrStatus === 'queued' || ocrStatus === 'processing'
      ? 'OCR 处理中'
      : ocrStatus === 'failed'
        ? 'OCR 失败'
        : ocrStatus === 'completed'
          ? '已可检索'
          : ocrStatus === 'bypassed'
            ? '已强制下发'
            : null;
  const ocrHeld = ocrStatus === 'queued' || ocrStatus === 'processing' || ocrStatus === 'failed';

  return (
    // `max-w-[8.5rem]` caps the tile (~136px) so a sparse final row can't
    // stretch a single cell wide and blow the cover up; the grid centers it.
    <article className='group relative mx-auto flex w-full max-w-[8.5rem] flex-col'>
      {/* Cover frame — the visual subject. Hover-only chrome lives inside. */}
      <div className='relative'>
        {/* Cover — real presigned image or a neutral placeholder. 3:4 ratio. */}
        {coverUrl ? (
          // biome-ignore lint/performance/noImgElement: presigned MinIO URLs are short-lived + external; next/image optimization is not configured for them.
          <img
            src={coverUrl}
            alt={`${title} 封面`}
            className='aspect-[3/4] w-full rounded-md bg-[#F9F9FB] object-cover shadow-[0_4px_10px_-5px_rgba(56,63,76,0.35)]'
          />
        ) : (
          <div className='flex aspect-[3/4] w-full items-center justify-center rounded-md bg-[#F9F9FB] shadow-[0_4px_10px_-5px_rgba(56,63,76,0.2)]'>
            <span className='text-caption text-text-tip'>封面占位</span>
          </div>
        )}

        {/* Select checkbox — top-left. Hover-revealed; stays visible while
            selected so the multi-select state is never ambiguous. */}
        <label
          htmlFor={checkboxId}
          className={[
            'bg-surface/85 absolute left-1.5 top-1.5 z-10 inline-flex cursor-pointer items-center rounded-sm p-0.5 backdrop-blur-sm transition-opacity',
            selected ? 'opacity-100' : 'opacity-0 focus-within:opacity-100 group-hover:opacity-100',
          ].join(' ')}
        >
          <input
            id={checkboxId}
            type='checkbox'
            aria-label={`选择 ${title}`}
            checked={selected}
            onChange={onToggleSelect}
            className='border-border accent-primary h-4 w-4 rounded-sm border'
          />
        </label>

        {/* Secrecy corner badge — bottom-left, tiny, only for non-公开. */}
        {showSecrecy ? (
          <div className='absolute bottom-1.5 left-1.5 z-10 origin-bottom-left scale-[0.78]'>
            <SecrecyBadge level={secrecyLevel} />
          </div>
        ) : null}

        {ocrLabel ? (
          <div
            className={[
              'absolute left-1.5 right-1.5 top-1.5 z-10 rounded px-1 py-0.5 text-center text-[10px] font-medium text-white',
              ocrStatus === 'failed'
                ? 'bg-[#D93025]'
                : ocrStatus === 'completed'
                  ? 'bg-[#1E8E3E]'
                  : 'bg-[#E8710A]',
            ].join(' ')}
          >
            {ocrLabel}
          </div>
        ) : null}

        {/* Action menu — top-right `⋯`. Hover-revealed (kept visible while the
            menu is open so it doesn't vanish under the pointer). */}
        <div
          ref={menuRef}
          className={[
            'absolute right-1.5 top-1.5 z-20 transition-opacity',
            menuOpen ? 'opacity-100' : 'opacity-0 focus-within:opacity-100 group-hover:opacity-100',
          ].join(' ')}
        >
          <button
            type='button'
            aria-label={`${title} 操作`}
            aria-haspopup='menu'
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen((v) => !v)}
            className='text-text-tip hover:text-primary bg-surface/85 inline-flex h-6 w-6 items-center justify-center rounded-md backdrop-blur-sm transition-colors hover:bg-[#FFF1E5]'
          >
            <MoreIcon width={16} height={16} />
          </button>
          {menuOpen ? (
            <div
              role='menu'
              className='border-border-light bg-surface absolute right-0 top-7 z-30 w-40 overflow-hidden rounded-md border py-1 shadow-[0_4px_16px_rgba(56,63,76,0.12)]'
            >
              <a
                role='menuitem'
                href={`/books/${id}`}
                className='text-body-sm text-text-primary flex items-center gap-2 px-3 py-1.5 hover:bg-[#F9F9FB]'
              >
                <DetailIcon width={16} height={16} />
                详情
              </a>
              <a
                role='menuitem'
                href={`/opds/v1/books/${id}/file`}
                className='text-body-sm text-text-primary flex items-center gap-2 px-3 py-1.5 hover:bg-[#F9F9FB]'
              >
                <DownloadIcon width={16} height={16} />
                下载
              </a>
              {/* 编辑 (write书目 metadata) — SUPER_ADMIN-only. Hidden for a
                  CURATOR; 详情/下载/加入书单 below stay (read + curation). */}
              {canManageBooks ? (
                <button
                  type='button'
                  role='menuitem'
                  onClick={() => {
                    setMenuOpen(false);
                    onEdit();
                  }}
                  className='text-body-sm text-text-primary flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-[#F9F9FB]'
                >
                  <EditIcon width={16} height={16} />
                  编辑
                </button>
              ) : null}
              {canManageBooks && ocrHeld && onOcrRetry ? (
                <button
                  type='button'
                  role='menuitem'
                  onClick={() => {
                    setMenuOpen(false);
                    onOcrRetry();
                  }}
                  className='text-body-sm text-text-primary flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-[#F9F9FB]'
                >
                  重试 OCR
                </button>
              ) : null}
              {canManageBooks && ocrHeld && onOcrBypass ? (
                <button
                  type='button'
                  role='menuitem'
                  onClick={() => {
                    setMenuOpen(false);
                    onOcrBypass();
                  }}
                  className='text-body-sm text-text-primary flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-[#F9F9FB]'
                >
                  强制下发原件
                </button>
              ) : null}
              <button
                type='button'
                role='menuitem'
                onClick={() => {
                  setMenuOpen(false);
                  onAddToCollection();
                }}
                className='text-body-sm text-text-primary flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-[#F9F9FB]'
              >
                <PlusIcon width={16} height={16} />
                {COLLECTION_LABELS.addToCollection}
              </button>
            </div>
          ) : null}
        </div>

        {/* 书单 chips — float over the cover bottom on hover only, so the resting
            card stays clean. Hidden entirely when the book is in no collection. */}
        {collections.length > 0 ? (
          <div className='absolute inset-x-0 bottom-0 z-10 flex flex-wrap gap-1 rounded-b-md bg-gradient-to-t from-black/55 to-transparent p-1.5 opacity-0 transition-opacity group-hover:opacity-100'>
            {collections.map((c) => (
              <span
                key={c.id}
                className='text-caption inline-flex items-center gap-1 rounded bg-white/85 px-1.5 py-0.5 text-[#383F4C] backdrop-blur-sm'
              >
                <span className='max-w-[6rem] truncate'>{c.name}</span>
                {c.isFeatured ? (
                  <span className='text-primary border-primary rounded border px-1 leading-none'>
                    {COLLECTION_LABELS.featured}
                  </span>
                ) : null}
              </span>
            ))}
          </div>
        ) : null}
      </div>

      {/* Title (≤2 lines) + author — the only resting text. Sized down a notch
          to match the denser ~120px tile. */}
      <h3
        className='text-text-primary mt-1.5 line-clamp-2 text-[11px] font-medium leading-snug'
        title={title}
      >
        {title}
      </h3>
      {author ? (
        <p className='text-text-tip mt-0.5 truncate text-[10px] leading-tight' title={author}>
          {author}
        </p>
      ) : null}
    </article>
  );
}
