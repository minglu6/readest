'use client';
/**
 * `<BookCard />` — a single book tile in the admin books grid (Dify-knowledge-
 * base style + a light bookshelf feel).
 *
 * Replaces the old SGTP table row. Shows the real cover (presigned MinIO URL,
 * 3:4 ratio) or a neutral placeholder, the title + author, a meta line
 * (format · size · secrecy badge), the book's 书单 chips, a select checkbox, and
 * a `⋯` action menu (详情 / 下载 / 编辑 / 加入书单).
 *
 * Visual contract: SGTP tokens drive the structural colors. The "bookshelf"
 * texture (a faint warm wood divider rendered by the parent grid + a soft cover
 * shadow here) is the only place we allow a sliver of custom color — the card
 * is treated as an atomic visual component, kept deliberately light so it reads
 * as "clean shelf", not heavy skeuomorphism. Chinese labels come from
 * `libs/business.ts`.
 */
import { useEffect, useId, useRef, useState } from 'react';
import { COLLECTION_LABELS, type SecrecyLevel } from '@/libs/business';
import { formatBytes } from '@/libs/format';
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
  format,
  fileSize,
  secrecyLevel,
  coverUrl,
  collections,
  selected,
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

  return (
    <article
      className={[
        'bg-surface group relative flex flex-col rounded-lg border p-3 transition-colors',
        selected ? 'border-primary' : 'border-border-light hover:border-border',
      ].join(' ')}
    >
      {/* Select checkbox — top-left, always visible so multi-select is obvious. */}
      <label
        htmlFor={checkboxId}
        className='bg-surface/80 absolute left-2 top-2 z-10 inline-flex cursor-pointer items-center rounded-sm p-1'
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

      {/* Action menu — top-right `⋯`. */}
      <div ref={menuRef} className='absolute right-2 top-2 z-10'>
        <button
          type='button'
          aria-label={`${title} 操作`}
          aria-haspopup='menu'
          aria-expanded={menuOpen}
          onClick={() => setMenuOpen((v) => !v)}
          className='text-text-tip hover:text-primary bg-surface/80 inline-flex h-7 w-7 items-center justify-center rounded-md transition-colors hover:bg-[#FFF1E5]'
        >
          <MoreIcon width={18} height={18} />
        </button>
        {menuOpen ? (
          <div
            role='menu'
            className='border-border-light bg-surface absolute right-0 top-8 z-20 w-32 overflow-hidden rounded-md border py-1 shadow-[0_4px_16px_rgba(56,63,76,0.12)]'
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

      {/* Cover — real presigned image or a neutral placeholder. 3:4 ratio. */}
      {coverUrl ? (
        // biome-ignore lint/performance/noImgElement: presigned MinIO URLs are short-lived + external; next/image optimization is not configured for them.
        <img
          src={coverUrl}
          alt={`${title} 封面`}
          className='mb-3 aspect-[3/4] w-full rounded-md bg-[#F9F9FB] object-contain shadow-[0_6px_14px_-6px_rgba(56,63,76,0.35)]'
        />
      ) : (
        <div className='mb-3 flex aspect-[3/4] w-full items-center justify-center rounded-md bg-[#F9F9FB] shadow-[0_6px_14px_-6px_rgba(56,63,76,0.2)]'>
          <span className='text-caption text-text-tip'>封面占位</span>
        </div>
      )}

      {/* Title (≤2 lines) + author. */}
      <h3 className='text-body-sm text-text-primary line-clamp-2 font-medium' title={title}>
        {title}
      </h3>
      {author ? <p className='text-caption text-text-tip mt-0.5 truncate'>{author}</p> : null}

      {/* Meta line: format · size · secrecy badge. */}
      <div className='text-caption text-text-secondary mt-2 flex flex-wrap items-center gap-x-1.5 gap-y-1'>
        <span>{format}</span>
        <span aria-hidden='true'>·</span>
        <span>{formatBytes(fileSize)}</span>
        <SecrecyBadge level={secrecyLevel} />
      </div>

      {/* 书单 chips — small, featured ones tagged. Hidden when the book is in
          no collection (keeps the card clean). */}
      {collections.length > 0 ? (
        <div className='mt-2 flex flex-wrap gap-1'>
          {collections.map((c) => (
            <span
              key={c.id}
              className='border-border-light bg-table-head-background text-caption text-text-secondary inline-flex items-center gap-1 rounded px-1.5 py-0.5'
            >
              <span className='max-w-[7rem] truncate'>{c.name}</span>
              {c.isFeatured ? (
                <span className='text-primary border-primary rounded border px-1 leading-none'>
                  {COLLECTION_LABELS.featured}
                </span>
              ) : null}
            </span>
          ))}
        </div>
      ) : null}
    </article>
  );
}
