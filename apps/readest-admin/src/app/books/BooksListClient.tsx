'use client';
/**
 * `<BooksListClient />` — the interactive shell for the admin books page
 * (see `page.tsx`).
 *
 * Receives the pre-fetched book array + collection metadata from the Server
 * Component and owns the **client-side** filter + pagination + collection
 * state. Per `prd.md` Q3/Q4 (and Epic B's small-catalog assumption), filtering
 * and pagination happen in the browser for this iteration.
 *
 * Layout (this redesign — Dify knowledge-base style + a light bookshelf feel):
 *   - Top **chip bar** for 书单 filtering (全部 / 未分组 / per-collection + count +
 *     精选 badge / `+ 新建书单`). Selecting a chip filters the grid. The active
 *     concrete 书单 exposes 编辑 / 删除.
 *   - A responsive **card grid** of `<BookCard />` replaces the old SGTP table.
 *     Each row of cards sits on a faint warm "shelf" divider.
 *   - A **bulk-action bar** floats in when ≥1 card is selected (已选 N · 加入书单 ·
 *     清除选择).
 *   - There is **no manual 生成封面 button**: covers for books missing one are
 *     backfilled automatically in the background on mount.
 *
 * Visual contract: only Tailwind tokens from `tailwind.config.ts` — no
 * hardcoded hex except inside atomic components (incl. `<BookCard />`). Chinese
 * labels come from `libs/business.ts`.
 */
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import BookCard, { type BookCardCollection } from '@/components/BookCard';
import BookFormDrawer, { type BookFormValues } from '@/components/BookFormDrawer';
import Button from '@/components/Button';
import ConfirmDialog from '@/components/ConfirmDialog';
import Drawer from '@/components/Drawer';
import Input from '@/components/Input';
import Pagination from '@/components/Pagination';
import { COLLECTION_LABELS, COVER_LABELS, type SecrecyLevel, UPLOAD_LABELS } from '@/libs/business';
import {
  COVER_EXTRACT_MAX_BYTES,
  COVER_EXTRACT_TIMEOUT,
  COVER_EXTRACT_TIMEOUT_MS,
  extractCoverWithTimeout,
} from '@/libs/coverExtract';
import type { SerializedBook, SerializedCollection } from './page';

interface Props {
  initialBooks: SerializedBook[];
  initialCollections?: SerializedCollection[];
  /** bookId -> collectionIds[] membership map (for filtering + card chips). */
  collectionIdsByBook?: Record<string, string[]>;
  /**
   * May the current user run book-write actions (上传/编辑/删除书)? Derived
   * server-side from `canManageBooks(user)` (SUPER_ADMIN-only) and passed as a
   * plain boolean — the client never sees the full user. `false` hides the
   * actions the API would 403; curation actions (书单/加入书单/筛选) stay visible for
   * every viewer (CURATOR + SUPER_ADMIN). Defaults to `false` so a missing prop
   * fails closed rather than exposing a write button. Pure UI tier; the API is
   * the real gate.
   */
  canManageBooks?: boolean;
}

// Grid-friendly page size — the WeChat-Reading-style dense grid runs up to 10
// columns on a wide screen; 40 fills four clean rows there while staying short
// on smaller breakpoints.
const PAGE_SIZE = 40;

/** Chip-bar filter selection — a sentinel or a concrete collection id. */
type CollectionFilter = 'all' | 'ungrouped' | { collectionId: string };

export default function BooksListClient({
  initialBooks,
  initialCollections = [],
  collectionIdsByBook = {},
  canManageBooks = false,
}: Props) {
  const router = useRouter();
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [filter, setFilter] = useState<CollectionFilter>('all');
  const [selectedBookIds, setSelectedBookIds] = useState<Set<string>>(new Set());

  // Collection create / edit drawer state.
  const [collectionDrawer, setCollectionDrawer] = useState<
    null | { kind: 'create' } | { kind: 'edit'; collection: SerializedCollection }
  >(null);
  // Delete-collection confirm state.
  const [deletingCollection, setDeletingCollection] = useState<SerializedCollection | null>(null);
  // Edit-book drawer state (opened from a card's ⋯ menu).
  const [editingBook, setEditingBook] = useState<SerializedBook | null>(null);
  // Bulk "加入书单" drawer state. `bookIds` is the scope: the current multi-select
  // (bulk bar) or a single book (card shortcut).
  const [bulkAdd, setBulkAdd] = useState<{ bookIds: string[] } | null>(null);
  // Upload success banner — survives the drawer close so the operator gets an
  // unambiguous "上传成功" signal (no more silent "卡在生成封面" ambiguity). When
  // `coverPending`, a non-blocking "封面生成中…" hint shows until the background
  // cover backfill settles.
  const [uploadStatus, setUploadStatus] = useState<{
    coverPending: boolean;
    ocrEnqueued?: boolean;
  } | null>(null);
  // Automatic background cover-backfill progress (replaces the manual button).
  const [coverGen, setCoverGen] = useState<{ done: number; total: number } | null>(null);

  // Books still missing a cover — the targets of the automatic backfill.
  const booksMissingCover = useMemo(() => initialBooks.filter((b) => !b.coverKey), [initialBooks]);

  // Per-session record of bookIds the auto-backfill already attempted, so a
  // `router.refresh()` (which re-renders + recomputes booksMissingCover) never
  // re-tries a book that just failed / was skipped — that would loop forever on
  // a cover-less file. Survives re-renders but resets on a full page reload
  // (intentional: a reload is the operator asking to try again).
  const attemptedCoverIds = useRef<Set<string>>(new Set());
  const coverRunning = useRef(false);

  const ungroupedCount = useMemo(
    () => initialBooks.filter((b) => (collectionIdsByBook[b.id]?.length ?? 0) === 0).length,
    [initialBooks, collectionIdsByBook],
  );

  // Apply the collection filter first, then the text search.
  const filtered = useMemo(() => {
    let base = initialBooks;
    if (filter === 'ungrouped') {
      base = base.filter((b) => (collectionIdsByBook[b.id]?.length ?? 0) === 0);
    } else if (typeof filter === 'object') {
      base = base.filter((b) => collectionIdsByBook[b.id]?.includes(filter.collectionId));
    }
    const q = search.trim().toLowerCase();
    if (q.length === 0) return base;
    return base.filter((b) => b.title.toLowerCase().includes(q));
  }, [initialBooks, collectionIdsByBook, filter, search]);

  // Reset to page 1 if the filter shrinks the list past the current page.
  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const startIdx = (safePage - 1) * PAGE_SIZE;
  const visibleBooks = filtered.slice(startIdx, startIdx + PAGE_SIZE);

  // The currently-selected concrete collection (null for all/ungrouped) — used
  // to enable edit / delete actions on the active 书单.
  const activeCollection =
    typeof filter === 'object'
      ? (initialCollections.find((c) => c.id === filter.collectionId) ?? null)
      : null;

  // id -> collection summary, for resolving a book's chips.
  const collectionById = useMemo(() => {
    const map = new Map<string, SerializedCollection>();
    for (const c of initialCollections) map.set(c.id, c);
    return map;
  }, [initialCollections]);

  const cardCollectionsFor = (bookId: string): BookCardCollection[] =>
    (collectionIdsByBook[bookId] ?? [])
      .map((id) => collectionById.get(id))
      .filter((c): c is SerializedCollection => c != null)
      .map((c) => ({ id: c.id, name: c.name, isFeatured: c.isFeatured }));

  const toggleRow = (id: string) => {
    setSelectedBookIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const allVisibleSelected =
    visibleBooks.length > 0 && visibleBooks.every((b) => selectedBookIds.has(b.id));

  const toggleAllVisible = () => {
    setSelectedBookIds((prev) => {
      const next = new Set(prev);
      if (allVisibleSelected) {
        for (const b of visibleBooks) next.delete(b.id);
      } else {
        for (const b of visibleBooks) next.add(b.id);
      }
      return next;
    });
  };

  /**
   * Automatic background cover backfill (replaces the old manual 生成封面 button).
   *
   * For each not-yet-attempted book with no `coverKey`: fetch its raw bytes from
   * the SUPER_ADMIN-only proxy (`GET /api/admin/books/:id/raw` — never exposes
   * the CRON secret to the browser), run the client cover extractor (pdfjs for
   * PDF, fflate for EPUB/CBZ), then POST the resulting blob to
   * `POST /api/admin/books/:id/cover`. Refreshes once at the end so newly-
   * covered books re-render.
   *
   * Robustness (so one pathological file can't stall the whole sequential run):
   *   1. **Oversize pre-check** — books whose recorded `fileSize` exceeds
   *      {@link COVER_EXTRACT_MAX_BYTES} are skipped before any download. A 75MB
   *      scanned PDF can pin the tab's memory inside pdfjs; never even fetch it.
   *   2. **Raw-fetch abort** — the download is bound to an `AbortController` on
   *      the same timeout budget, so a slow/huge transfer can't hang forever.
   *   3. **Extraction timeout** — `extractCoverWithTimeout` races pdfjs against
   *      {@link COVER_EXTRACT_TIMEOUT_MS}; a hang resolves to the timeout
   *      sentinel and the loop moves to the next book.
   *
   * Loop-safety: every targeted book is recorded in `attemptedCoverIds` up-front
   * so the post-refresh re-run (which recomputes `booksMissingCover`) never
   * retries a book that just failed / was skipped.
   */
  const runCoverBackfill = useCallback(async () => {
    if (coverRunning.current) return;
    const targets = booksMissingCover.filter((b) => !attemptedCoverIds.current.has(b.id));
    if (targets.length === 0) return;
    coverRunning.current = true;
    for (const b of targets) attemptedCoverIds.current.add(b.id);
    setCoverGen({ done: 0, total: targets.length });
    let attachedAny = false;
    for (const book of targets) {
      try {
        // (1) Oversize pre-check — skip before downloading anything.
        if (book.fileSize > COVER_EXTRACT_MAX_BYTES) continue;

        // (2) Abort the raw download if it overruns the per-book budget.
        const controller = new AbortController();
        const abortTimer = setTimeout(() => controller.abort(), COVER_EXTRACT_TIMEOUT_MS);
        let blob: Blob;
        try {
          const rawRes = await fetch(`/api/admin/books/${book.id}/raw`, {
            signal: controller.signal,
          });
          if (!rawRes.ok) continue;
          blob = await rawRes.blob();
        } catch {
          // Aborted (timeout) or network failure → skip, don't abort the batch.
          continue;
        } finally {
          clearTimeout(abortTimer);
        }

        // `extractCover` keys off the File name extension, so reconstruct a
        // File with the book's format so PDF/EPUB/CBZ dispatch correctly.
        const ext = book.format.toLowerCase();
        const file = new File([blob], `${book.hash}.${ext}`, {
          type: blob.type || 'application/octet-stream',
        });
        // (3) Extraction with timeout — a pdfjs hang resolves to the sentinel.
        const cover = await extractCoverWithTimeout(file);
        if (cover === COVER_EXTRACT_TIMEOUT || cover === null) continue;
        const coverExt =
          cover.type === 'image/png' ? 'png' : cover.type === 'image/webp' ? 'webp' : 'jpg';
        const fd = new FormData();
        fd.set('cover', cover, `cover.${coverExt}`);
        const postRes = await fetch(`/api/admin/books/${book.id}/cover`, {
          method: 'POST',
          body: fd,
        });
        if (postRes.ok) attachedAny = true;
      } catch {
        // Swallow — this book stays cover-less but is already marked attempted.
      } finally {
        setCoverGen((prev) => (prev ? { ...prev, done: prev.done + 1 } : prev));
      }
    }
    coverRunning.current = false;
    setCoverGen(null);
    // Only refresh when at least one cover landed — avoids a needless refresh
    // (and re-render churn) when every target was skipped / failed.
    if (attachedAny) router.refresh();
  }, [booksMissingCover, router]);

  // Kick the backfill on mount and after any refresh that still leaves
  // cover-less, not-yet-attempted books. `attemptedCoverIds` guards against the
  // infinite-retry loop; `coverRunning` guards StrictMode's double-invoke.
  useEffect(() => {
    void runCoverBackfill();
  }, [runCoverBackfill]);

  const handleReset = () => {
    setSearch('');
    setPage(1);
  };

  const selectFilter = (next: CollectionFilter) => {
    setFilter(next);
    setPage(1);
  };

  const collectionsForDrawer = initialCollections.map((c) => ({ id: c.id, name: c.name }));
  const selectedCount = selectedBookIds.size;

  return (
    <main className='p-page-x space-y-section pb-24'>
      <header className='space-y-2'>
        <h1 className='text-heading-2 text-text-primary'>书目列表</h1>
        <p className='text-body-sm text-text-secondary'>共 {initialBooks.length} 条记录。</p>
        {/* Curator-mode hint — only when the viewer can't manage书目, so they
            know up-front their scope is策展 (书单/精选) rather than catalog入库. */}
        {canManageBooks ? null : (
          <p className='text-caption text-text-tip'>{COLLECTION_LABELS.curatorModeHint}</p>
        )}
      </header>

      {/* Upload success banner — explicit, dismissible "上传成功" signal that
          outlives the drawer close (fixes the old silent-failure feel). Shows a
          non-blocking "封面生成中…" suffix while the cover backfills. */}
      {uploadStatus ? (
        <div
          role='status'
          className='border-border-light bg-surface text-body-sm text-text-primary flex items-center justify-between rounded-lg border px-4 py-2'
        >
          <span>
            {UPLOAD_LABELS.uploadSucceeded}
            {uploadStatus.ocrEnqueued ? (
              <span className='text-text-tip ml-2'>扫描版已入队 OCR，完成后将自动下发</span>
            ) : null}
            {uploadStatus.coverPending ? (
              <span className='text-text-tip ml-2'>{UPLOAD_LABELS.coverPending}</span>
            ) : null}
          </span>
          <button
            type='button'
            onClick={() => setUploadStatus(null)}
            className='text-text-tip hover:text-text-primary text-caption'
          >
            关闭
          </button>
        </div>
      ) : null}

      {/* Lightweight auto-backfill progress hint (no button anymore). */}
      {coverGen ? (
        <div
          role='status'
          className='border-border-light bg-surface text-body-sm text-text-secondary rounded-lg border px-4 py-2'
        >
          {COVER_LABELS.autoBackfilling} {coverGen.done}/{coverGen.total}…
        </div>
      ) : null}

      {/* 书单 chip bar — Epic B filter, redesigned from the old left sidebar. */}
      <section className='bg-surface p-card space-y-3 rounded-lg'>
        <div className='flex flex-wrap items-center gap-2'>
          <CollectionChip
            label={COLLECTION_LABELS.allBooks}
            count={initialBooks.length}
            active={filter === 'all'}
            onClick={() => selectFilter('all')}
          />
          <CollectionChip
            label={COLLECTION_LABELS.ungrouped}
            count={ungroupedCount}
            active={filter === 'ungrouped'}
            onClick={() => selectFilter('ungrouped')}
          />
          {initialCollections.map((c) => (
            <CollectionChip
              key={c.id}
              label={c.name}
              count={c.bookCount}
              featured={c.isFeatured}
              active={typeof filter === 'object' && filter.collectionId === c.id}
              onClick={() => selectFilter({ collectionId: c.id })}
            />
          ))}
          <button
            type='button'
            onClick={() => setCollectionDrawer({ kind: 'create' })}
            className='border-border text-body-sm text-text-secondary hover:border-primary hover:text-primary inline-flex items-center rounded-md border border-dashed px-3 py-1.5 transition-colors'
          >
            + {COLLECTION_LABELS.newCollection}
          </button>
        </div>
        {activeCollection ? (
          <div className='border-border-light flex items-center gap-2 border-t pt-3'>
            <span className='text-body-sm text-text-secondary'>
              当前书单：{activeCollection.name}
            </span>
            <Button
              variant='secondary'
              onClick={() => setCollectionDrawer({ kind: 'edit', collection: activeCollection })}
            >
              {COLLECTION_LABELS.editCollection}
            </Button>
            <Button variant='secondary' onClick={() => setDeletingCollection(activeCollection)}>
              {COLLECTION_LABELS.deleteCollection}
            </Button>
          </div>
        ) : null}
      </section>

      {/* Filter + action zone. */}
      <section className='flex flex-wrap items-center justify-between gap-2'>
        <div className='flex items-center gap-2'>
          <div className='w-72'>
            <Input
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder='搜索标题…'
            />
          </div>
          <Button variant='secondary' onClick={handleReset}>
            重置
          </Button>
          {visibleBooks.length > 0 ? (
            <label className='text-body-sm text-text-secondary inline-flex cursor-pointer items-center gap-1.5'>
              <input
                type='checkbox'
                aria-label='全选当前页'
                checked={allVisibleSelected}
                onChange={toggleAllVisible}
                className='border-border accent-primary h-4 w-4 rounded-sm border'
              />
              全选当前页
            </label>
          ) : null}
        </div>
        {/* 新增 (upload书目) — book-write action, SUPER_ADMIN-only. Hidden for a
            CURATOR so they never click into a 403. */}
        {canManageBooks ? (
          <Button variant='primary' onClick={() => setUploadOpen(true)}>
            新增
          </Button>
        ) : null}
      </section>

      {/* Card grid — replaces the SGTP table. Empty state when there's nothing
          to show. The grid sits on a faint warm panel (a light "bookshelf"
          wash) and every card carries a soft cover shadow, so the page reads as
          a clean shelf rather than heavy skeuomorphism. */}
      {visibleBooks.length === 0 ? (
        <section className='bg-surface text-body-sm text-text-tip flex items-center justify-center rounded-lg py-16'>
          {search ? '未找到匹配书目' : '暂无书目'}
        </section>
      ) : (
        <section
          className='grid grid-cols-4 gap-x-3 gap-y-5 rounded-lg p-4 sm:grid-cols-5 md:grid-cols-7 lg:grid-cols-9 xl:grid-cols-10'
          style={{
            // Extremely light warm wash + a hair of inset warm shading at the
            // bottom — enough to suggest "shelf" without looking like a texture.
            backgroundColor: 'rgba(255,146,51,0.03)',
            boxShadow: 'inset 0 -2px 0 rgba(255,146,51,0.08)',
          }}
        >
          {visibleBooks.map((b) => (
            <BookCard
              key={b.id}
              id={b.id}
              title={b.title}
              author={b.author}
              format={b.format}
              fileSize={b.fileSize}
              secrecyLevel={b.metadata.secrecyLevel as SecrecyLevel}
              coverUrl={b.coverUrl}
              collections={cardCollectionsFor(b.id)}
              selected={selectedBookIds.has(b.id)}
              // Gates the card's 编辑 menu item — a book-write action the API
              // restricts to SUPER_ADMIN. 详情/下载/加入书单 (read + curation) stay.
              canManageBooks={canManageBooks}
              ocrStatus={b.ocrStatus}
              onToggleSelect={() => toggleRow(b.id)}
              onEdit={() => setEditingBook(b)}
              onAddToCollection={() => setBulkAdd({ bookIds: [b.id] })}
              onOcrRetry={() => {
                void (async () => {
                  const res = await fetch(`/api/admin/books/${b.id}/ocr/retry`, { method: 'POST' });
                  if (!res.ok) {
                    const body = (await res.json().catch(() => ({}))) as { message?: string };
                    throw new Error(body.message ?? `重试失败：HTTP ${res.status}`);
                  }
                  router.refresh();
                })().catch((err) => {
                  console.error(err);
                  window.alert(err instanceof Error ? err.message : '重试 OCR 失败');
                });
              }}
              onOcrBypass={() => {
                void (async () => {
                  const res = await fetch(`/api/admin/books/${b.id}/ocr/bypass`, { method: 'POST' });
                  if (!res.ok) {
                    const body = (await res.json().catch(() => ({}))) as { message?: string };
                    throw new Error(body.message ?? `强制下发失败：HTTP ${res.status}`);
                  }
                  router.refresh();
                })().catch((err) => {
                  console.error(err);
                  window.alert(err instanceof Error ? err.message : '强制下发失败');
                });
              }}
            />
          ))}
        </section>
      )}

      {/* Pagination zone — SGTP §8.7 */}
      <section>
        <Pagination
          current={safePage}
          total={filtered.length}
          pageSize={PAGE_SIZE}
          onChange={setPage}
          onJump={setPage}
        />
      </section>

      {/* Bulk-action bar — floats in when ≥1 card is selected. */}
      {selectedCount > 0 ? (
        <div className='pointer-events-none fixed inset-x-0 bottom-4 z-30 flex justify-center px-4'>
          <div className='border-border-light bg-surface pointer-events-auto flex items-center gap-3 rounded-lg border px-4 py-2 shadow-[0_8px_24px_rgba(56,63,76,0.16)]'>
            <span className='text-body-sm text-text-primary'>已选 {selectedCount}</span>
            <Button
              variant='primary'
              disabled={initialCollections.length === 0}
              onClick={() => setBulkAdd({ bookIds: [...selectedBookIds] })}
            >
              {COLLECTION_LABELS.addToCollection}
            </Button>
            <Button variant='secondary' onClick={() => setSelectedBookIds(new Set())}>
              清除选择
            </Button>
          </div>
        </div>
      ) : null}

      <BookFormDrawer
        open={uploadOpen}
        mode={{ kind: 'create' }}
        collections={collectionsForDrawer}
        // Standing in a specific collection's filter view? Default-check it so
        // the upload lands in that collection (tag model — still editable).
        defaultCollectionIds={typeof filter === 'object' ? [filter.collectionId] : undefined}
        onClose={() => setUploadOpen(false)}
        onSuccess={() => {
          router.refresh();
        }}
        onUploaded={({ coverPending, ocrEnqueued }) =>
          setUploadStatus({ coverPending, ocrEnqueued })
        }
        onCoverSettled={() => {
          // Cover backfill settled — refresh so a freshly-attached cover shows
          // up, and drop the "封面生成中…" hint (keep the success banner).
          setUploadStatus({ coverPending: false });
          router.refresh();
        }}
      />

      {editingBook ? (
        <BookFormDrawer
          open
          mode={{
            kind: 'edit',
            bookId: editingBook.id,
            readonly: {
              hash: editingBook.hash,
              format: editingBook.format,
              fileSize: editingBook.fileSize,
            },
            initial: bookToFormValues(editingBook, collectionIdsByBook[editingBook.id] ?? []),
          }}
          collections={collectionsForDrawer}
          onClose={() => setEditingBook(null)}
          onSuccess={() => {
            setEditingBook(null);
            router.refresh();
          }}
        />
      ) : null}

      {collectionDrawer ? (
        <CollectionFormDrawer
          mode={collectionDrawer}
          onClose={() => setCollectionDrawer(null)}
          onSuccess={() => {
            setCollectionDrawer(null);
            router.refresh();
          }}
        />
      ) : null}

      {bulkAdd ? (
        <BulkAddDrawer
          collections={initialCollections}
          bookIds={bulkAdd.bookIds}
          onClose={() => setBulkAdd(null)}
          onSuccess={() => {
            setBulkAdd(null);
            setSelectedBookIds(new Set());
            router.refresh();
          }}
        />
      ) : null}

      <ConfirmDialog
        open={deletingCollection !== null}
        title={COLLECTION_LABELS.deleteCollection}
        message={
          <span>
            将删除「<b>{deletingCollection?.name}</b>
            」（仅移除书单归属，不会删除书本身）。是否继续？
          </span>
        }
        confirmLabel='确认删除'
        onConfirm={async () => {
          if (!deletingCollection) return;
          await fetch(`/api/admin/collections/${deletingCollection.id}`, { method: 'DELETE' });
          setDeletingCollection(null);
          setFilter('all');
          router.refresh();
        }}
        onCancel={() => setDeletingCollection(null)}
      />
    </main>
  );
}

/** Map a serialized book + its collection ids into the edit-drawer form shape. */
function bookToFormValues(book: SerializedBook, collectionIds: string[]): BookFormValues {
  return {
    title: book.title,
    author: book.author ?? '',
    category: book.metadata.category ?? '',
    departments: book.metadata.departments ?? [],
    secrecyLevel: book.metadata.secrecyLevel as SecrecyLevel,
    description: book.metadata.description ?? '',
    collectionIds,
  };
}

/** A single 书单 filter chip in the top chip bar. */
function CollectionChip({
  label,
  count,
  active,
  featured,
  onClick,
}: {
  label: string;
  count: number;
  active: boolean;
  featured?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type='button'
      onClick={onClick}
      className={[
        'text-body-sm inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 transition-colors',
        active
          ? 'border-primary bg-primary-light text-primary'
          : 'border-border text-text-secondary hover:border-border-dark hover:text-text-primary',
      ].join(' ')}
    >
      <span className='max-w-[10rem] truncate'>{label}</span>
      {featured ? (
        <span className='text-caption text-primary border-primary rounded border px-1 leading-none'>
          {COLLECTION_LABELS.featured}
        </span>
      ) : null}
      <span
        className={['text-caption rounded px-1', active ? 'text-primary' : 'text-text-tip'].join(
          ' ',
        )}
      >
        {count}
      </span>
    </button>
  );
}

/**
 * `<CollectionFormDrawer />` — create / edit a 书单. Hosted in the shared
 * `<Drawer />`. Single-column (name / description / 精选 switch) per SGTP
 * §11.12.
 */
function CollectionFormDrawer({
  mode,
  onClose,
  onSuccess,
}: {
  mode: { kind: 'create' } | { kind: 'edit'; collection: SerializedCollection };
  onClose: () => void;
  onSuccess: () => void;
}) {
  const initialName = mode.kind === 'edit' ? mode.collection.name : '';
  const initialDesc = mode.kind === 'edit' ? (mode.collection.description ?? '') : '';
  const initialFeatured = mode.kind === 'edit' ? mode.collection.isFeatured : false;

  const [name, setName] = useState(initialName);
  const [description, setDescription] = useState(initialDesc);
  const [isFeatured, setIsFeatured] = useState(initialFeatured);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [nameError, setNameError] = useState<string | null>(null);

  const handleSubmit = async () => {
    if (name.trim().length === 0) {
      setNameError('请填写名称');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const body = {
        name: name.trim(),
        description: description.trim().length > 0 ? description.trim() : null,
        isFeatured,
      };
      const res =
        mode.kind === 'create'
          ? await fetch('/api/admin/collections', {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify(body),
            })
          : await fetch(`/api/admin/collections/${mode.collection.id}`, {
              method: 'PUT',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify(body),
            });
      if (!res.ok) {
        const payload = (await res.json().catch(() => ({}))) as { message?: string };
        throw new Error(payload.message ?? `提交失败：HTTP ${res.status}`);
      }
      setBusy(false);
      onSuccess();
    } catch (err) {
      setError(err instanceof Error ? err.message : '提交失败');
      setBusy(false);
    }
  };

  const footer = (
    <>
      <Button variant='secondary' onClick={onClose} disabled={busy}>
        取消
      </Button>
      <Button variant='primary' onClick={handleSubmit} disabled={busy}>
        {busy ? '提交中…' : mode.kind === 'create' ? '创建' : '保存'}
      </Button>
    </>
  );

  const title =
    mode.kind === 'create' ? COLLECTION_LABELS.newCollection : COLLECTION_LABELS.editCollection;

  return (
    <Drawer open title={title} onClose={onClose} footer={footer}>
      <form className='space-y-section' onSubmit={(e) => e.preventDefault()}>
        <div>
          <span className='mb-label-gap text-body-sm text-text-primary block'>
            名称<span className='text-error'> *</span>
          </span>
          <Input
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              if (nameError && e.target.value.trim().length > 0) setNameError(null);
            }}
            placeholder='请填写书单名称'
          />
          {nameError ? <p className='text-caption text-error mt-1'>{nameError}</p> : null}
        </div>

        <div>
          <span className='mb-label-gap text-body-sm text-text-primary block'>简介</span>
          <textarea
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder='可选，最长 500 字'
            maxLength={500}
            className='border-border bg-surface text-body-sm text-text-primary placeholder:text-text-tip focus:border-primary block min-h-[72px] w-full rounded-md border px-2 py-2 outline-none transition-colors hover:border-[#FFC28C] focus:shadow-[0_0_0_3px_#FFF1E5]'
          />
        </div>

        <label className='text-body-sm text-text-primary inline-flex cursor-pointer items-center gap-2'>
          <input
            type='checkbox'
            checked={isFeatured}
            onChange={(e) => setIsFeatured(e.target.checked)}
            className='border-border accent-primary h-4 w-4 rounded-sm border'
          />
          {COLLECTION_LABELS.featured}
        </label>

        {error ? (
          <p role='alert' className='text-caption text-error'>
            {error}
          </p>
        ) : null}
      </form>
    </Drawer>
  );
}

/**
 * `<BulkAddDrawer />` — pick a target 书单 and add the selected books to it.
 * Calls `POST /api/admin/collections/:id/books` with the selected bookIds.
 */
function BulkAddDrawer({
  collections,
  bookIds,
  onClose,
  onSuccess,
}: {
  collections: SerializedCollection[];
  bookIds: string[];
  onClose: () => void;
  onSuccess: () => void;
}) {
  const [targetId, setTargetId] = useState(collections[0]?.id ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async () => {
    if (!targetId) {
      setError('请选择目标书单');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/admin/collections/${targetId}/books`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ bookIds }),
      });
      if (!res.ok) {
        const payload = (await res.json().catch(() => ({}))) as { message?: string };
        throw new Error(payload.message ?? `提交失败：HTTP ${res.status}`);
      }
      setBusy(false);
      onSuccess();
    } catch (err) {
      setError(err instanceof Error ? err.message : '提交失败');
      setBusy(false);
    }
  };

  const footer = (
    <>
      <Button variant='secondary' onClick={onClose} disabled={busy}>
        取消
      </Button>
      <Button variant='primary' onClick={handleSubmit} disabled={busy}>
        {busy ? '提交中…' : '加入'}
      </Button>
    </>
  );

  return (
    <Drawer open title={COLLECTION_LABELS.addToCollection} onClose={onClose} footer={footer}>
      <form className='space-y-section' onSubmit={(e) => e.preventDefault()}>
        <p className='text-body-sm text-text-secondary'>已选 {bookIds.length} 本书。</p>
        <div>
          <span className='mb-label-gap text-body-sm text-text-primary block'>
            {COLLECTION_LABELS.collection}
          </span>
          <select
            value={targetId}
            onChange={(e) => setTargetId(e.target.value)}
            className='border-border bg-surface text-body-sm text-text-primary focus:border-primary block h-8 w-full rounded-md border px-2 outline-none transition-colors hover:border-[#FFC28C] focus:shadow-[0_0_0_3px_#FFF1E5]'
          >
            {collections.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>
        {error ? (
          <p role='alert' className='text-caption text-error'>
            {error}
          </p>
        ) : null}
      </form>
    </Drawer>
  );
}
