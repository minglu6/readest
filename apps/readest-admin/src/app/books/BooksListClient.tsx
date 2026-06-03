'use client';
/**
 * `<BooksListClient />` — the interactive shell for the SGTP books list page
 * (see `page.tsx`).
 *
 * Receives the pre-fetched book array + collection metadata from the Server
 * Component and owns the **client-side** filter + pagination + collection
 * sidebar state. Per `prd.md` Q3/Q4 (and Epic B's small-catalog assumption),
 * filtering and pagination happen in the browser for this iteration.
 *
 * Epic B additions:
 *   - Left sidebar: 全部 / 未分组 / per-collection nav (each with a book count).
 *     Selecting a node filters the right-hand table.
 *   - 新建书单 button → CollectionFormDrawer (name / description / 精选 switch).
 *     The currently-selected collection can be edited / deleted.
 *   - Row multi-select → 「加入书单」 bulk action (pick a target collection).
 *
 * Visual contract: only Tailwind tokens from `tailwind.config.ts` — no
 * hardcoded hex except inside the existing atomic components. Chinese labels
 * come from `libs/business.ts` (COLLECTION_LABELS).
 */
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import BookFormDrawer from '@/components/BookFormDrawer';
import Button from '@/components/Button';
import ConfirmDialog from '@/components/ConfirmDialog';
import Drawer from '@/components/Drawer';
import IconButton from '@/components/IconButton';
import Input from '@/components/Input';
import Pagination from '@/components/Pagination';
import SecrecyBadge from '@/components/SecrecyBadge';
import Table, { type ColumnDef } from '@/components/Table';
import { DetailIcon, DownloadIcon } from '@/components/icons';
import { COLLECTION_LABELS, COVER_LABELS, type SecrecyLevel, UPLOAD_LABELS } from '@/libs/business';
import {
  COVER_EXTRACT_MAX_BYTES,
  COVER_EXTRACT_TIMEOUT,
  COVER_EXTRACT_TIMEOUT_MS,
  extractCoverWithTimeout,
} from '@/libs/coverExtract';
import { formatBytes, formatDateTime } from '@/libs/format';
import type { SerializedBook, SerializedCollection } from './page';

interface Props {
  initialBooks: SerializedBook[];
  initialCollections?: SerializedCollection[];
  /** bookId -> collectionIds[] membership map (for sidebar filtering). */
  collectionIdsByBook?: Record<string, string[]>;
}

const PAGE_SIZE = 10; // SGTP §8.7 default.

/** Sidebar filter selection — a sentinel or a concrete collection id. */
type CollectionFilter = 'all' | 'ungrouped' | { collectionId: string };

export default function BooksListClient({
  initialBooks,
  initialCollections = [],
  collectionIdsByBook = {},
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
  // Bulk "加入书单" drawer state.
  const [bulkAddOpen, setBulkAddOpen] = useState(false);
  // Upload success banner — survives the drawer close so the operator gets an
  // unambiguous "上传成功" signal (no more silent "卡在生成封面" ambiguity). When
  // `coverPending`, a non-blocking "封面生成中…" hint shows until the background
  // cover backfill settles.
  const [uploadStatus, setUploadStatus] = useState<{ coverPending: boolean } | null>(null);
  // Batch cover-generation state (A2 follow-up).
  const [coverGen, setCoverGen] = useState<{
    running: boolean;
    done: number;
    total: number;
    succeeded: number;
    failed: number;
    skipped: number;
  } | null>(null);

  // Books still missing a cover — the targets of the 生成封面 batch action.
  const booksMissingCover = useMemo(() => initialBooks.filter((b) => !b.coverKey), [initialBooks]);

  const ungroupedCount = useMemo(
    () => initialBooks.filter((b) => (collectionIdsByBook[b.id]?.length ?? 0) === 0).length,
    [initialBooks, collectionIdsByBook],
  );

  // Apply the sidebar collection filter first, then the text search.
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

  const columns: ColumnDef<SerializedBook>[] = [
    {
      key: 'select',
      title: (
        <input
          type='checkbox'
          aria-label='全选当前页'
          checked={allVisibleSelected}
          onChange={toggleAllVisible}
          className='border-border accent-primary h-4 w-4 rounded-sm border'
        />
      ),
      width: 44,
      align: 'center',
      render: (b) => (
        <input
          type='checkbox'
          aria-label={`选择 ${b.title}`}
          checked={selectedBookIds.has(b.id)}
          onChange={() => toggleRow(b.id)}
          className='border-border accent-primary h-4 w-4 rounded-sm border'
        />
      ),
    },
    {
      key: 'title',
      title: '标题',
      render: (b) => b.title,
    },
    {
      key: 'author',
      title: '作者',
      render: (b) => b.author ?? '—',
    },
    {
      key: 'format',
      title: '格式',
      width: 96,
      render: (b) => b.format,
    },
    {
      key: 'fileSize',
      title: '大小',
      width: 120,
      render: (b) => formatBytes(b.fileSize),
    },
    {
      key: 'departments',
      title: '部门',
      render: (b) => {
        const list = b.metadata.departments;
        if (!list || list.length === 0) return '—';
        return list.join('、');
      },
    },
    {
      key: 'secrecyLevel',
      title: '密级',
      width: 120,
      align: 'center',
      render: (b) => <SecrecyBadge level={b.metadata.secrecyLevel as SecrecyLevel} />,
    },
    {
      key: 'uploadedAt',
      title: '上传时间',
      width: 180,
      render: (b) => formatDateTime(b.uploadedAt),
    },
    {
      key: 'actions',
      title: '操作',
      width: 120,
      align: 'center',
      fixed: 'right',
      render: (b) => (
        <div className='flex items-center justify-center gap-1'>
          <IconButton as='a' href={`/books/${b.id}`} icon={<DetailIcon />} tooltip='详情' />
          <IconButton
            as='a'
            href={`/opds/v1/books/${b.id}/file`}
            icon={<DownloadIcon />}
            tooltip='下载'
          />
        </div>
      ),
    },
  ];

  /**
   * Batch cover generation (A2 follow-up; A1 robustness hardening).
   *
   * For each book with no `coverKey`: fetch its raw bytes from the
   * SUPER_ADMIN-only proxy (`GET /api/admin/books/:id/raw` — never exposes the
   * CRON secret to the browser), run the client cover extractor (pdfjs for PDF,
   * fflate for EPUB/CBZ), then POST the resulting blob to
   * `POST /api/admin/books/:id/cover`. Refreshes once at the end so newly-covered
   * books re-render.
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
   * Skipped books (oversize, timeout, or no extractable cover) count as
   * `skipped`; genuine errors (HTTP failures, POST failures) count as `failed`.
   */
  const handleGenerateCovers = async () => {
    const targets = booksMissingCover;
    if (targets.length === 0 || coverGen?.running) return;
    setCoverGen({
      running: true,
      done: 0,
      total: targets.length,
      succeeded: 0,
      failed: 0,
      skipped: 0,
    });
    let succeeded = 0;
    let failed = 0;
    let skipped = 0;
    for (const book of targets) {
      try {
        // (1) Oversize pre-check — skip before downloading anything.
        if (book.fileSize > COVER_EXTRACT_MAX_BYTES) {
          skipped++;
          continue;
        }

        // (2) Abort the raw download if it overruns the per-book budget.
        const controller = new AbortController();
        const abortTimer = setTimeout(() => controller.abort(), COVER_EXTRACT_TIMEOUT_MS);
        let blob: Blob;
        try {
          const rawRes = await fetch(`/api/admin/books/${book.id}/raw`, {
            signal: controller.signal,
          });
          if (!rawRes.ok) {
            failed++;
            continue;
          }
          blob = await rawRes.blob();
        } catch {
          // Aborted (timeout) or network failure → skip, don't abort the batch.
          skipped++;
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
        if (cover === COVER_EXTRACT_TIMEOUT || cover === null) {
          skipped++;
          continue;
        }
        const coverExt =
          cover.type === 'image/png' ? 'png' : cover.type === 'image/webp' ? 'webp' : 'jpg';
        const fd = new FormData();
        fd.set('cover', cover, `cover.${coverExt}`);
        const postRes = await fetch(`/api/admin/books/${book.id}/cover`, {
          method: 'POST',
          body: fd,
        });
        if (postRes.ok) succeeded++;
        else failed++;
      } catch {
        failed++;
      } finally {
        setCoverGen((prev) =>
          prev ? { ...prev, done: prev.done + 1, succeeded, failed, skipped } : prev,
        );
      }
    }
    setCoverGen((prev) => (prev ? { ...prev, running: false, succeeded, failed, skipped } : prev));
    router.refresh();
  };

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
    <main className='p-page-x space-y-section'>
      <header className='space-y-2'>
        <h1 className='text-heading-2 text-text-primary'>书目列表</h1>
        <p className='text-body-sm text-text-secondary'>共 {initialBooks.length} 条记录。</p>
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

      <div className='gap-section grid grid-cols-1 md:grid-cols-[220px_minmax(0,1fr)]'>
        {/* Collection sidebar — Epic B. */}
        <aside className='bg-surface p-card space-y-3 rounded-lg'>
          <div className='flex items-center justify-between'>
            <h2 className='text-heading-4 text-text-primary'>{COLLECTION_LABELS.collection}</h2>
            <Button variant='secondary' onClick={() => setCollectionDrawer({ kind: 'create' })}>
              {COLLECTION_LABELS.newCollection}
            </Button>
          </div>
          <nav className='space-y-1'>
            <SidebarItem
              label={COLLECTION_LABELS.allBooks}
              count={initialBooks.length}
              active={filter === 'all'}
              onClick={() => selectFilter('all')}
            />
            <SidebarItem
              label={COLLECTION_LABELS.ungrouped}
              count={ungroupedCount}
              active={filter === 'ungrouped'}
              onClick={() => selectFilter('ungrouped')}
            />
            {initialCollections.length === 0 ? (
              <p className='text-caption text-text-tip px-2 py-1'>
                {COLLECTION_LABELS.noCollections}
              </p>
            ) : (
              initialCollections.map((c) => (
                <SidebarItem
                  key={c.id}
                  label={c.name}
                  count={c.bookCount}
                  featured={c.isFeatured}
                  active={typeof filter === 'object' && filter.collectionId === c.id}
                  onClick={() => selectFilter({ collectionId: c.id })}
                />
              ))
            )}
          </nav>
          {activeCollection ? (
            <div className='border-border-light flex gap-2 border-t pt-3'>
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
        </aside>

        <div className='space-y-section min-w-0'>
          {/* Filter zone — SGTP §8.1.1 */}
          <section className='bg-surface p-card flex items-center gap-2 rounded-lg'>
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
          </section>

          {/* Action zone — SGTP §8.1.2. */}
          <section className='flex items-center justify-between gap-2'>
            <div className='text-body-sm text-text-secondary'>
              {coverGen?.running
                ? `${COVER_LABELS.progressPrefix} ${coverGen.done}/${coverGen.total}`
                : coverGen && !coverGen.running
                  ? `${COVER_LABELS.generateCovers}：${COVER_LABELS.succeeded} ${coverGen.succeeded}、${COVER_LABELS.failed} ${coverGen.failed}、${COVER_LABELS.skipped} ${coverGen.skipped}${coverGen.skipped > 0 ? COVER_LABELS.skippedHint : ''}`
                  : selectedCount > 0
                    ? `已选 ${selectedCount} 项`
                    : ''}
            </div>
            <div className='flex gap-2'>
              <Button
                variant='secondary'
                disabled={booksMissingCover.length === 0 || coverGen?.running}
                onClick={handleGenerateCovers}
              >
                {coverGen?.running
                  ? COVER_LABELS.generating
                  : `${COVER_LABELS.generateCovers}（${booksMissingCover.length}）`}
              </Button>
              <Button
                variant='secondary'
                disabled={selectedCount === 0 || initialCollections.length === 0}
                onClick={() => setBulkAddOpen(true)}
              >
                {COLLECTION_LABELS.addToCollection}
              </Button>
              <Button variant='primary' onClick={() => setUploadOpen(true)}>
                新增
              </Button>
            </div>
          </section>

          {/* Table zone — SGTP §8.2-8.4 */}
          <section className='bg-surface overflow-hidden rounded-lg'>
            <Table<SerializedBook>
              columns={columns}
              dataSource={visibleBooks}
              rowKey='id'
              emptyText={search ? '未找到匹配书目' : '暂无书目'}
            />
          </section>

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
        </div>
      </div>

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
        onUploaded={({ coverPending }) => setUploadStatus({ coverPending })}
        onCoverSettled={() => {
          // Cover backfill settled — refresh so a freshly-attached cover shows
          // up, and drop the "封面生成中…" hint (keep the success banner).
          setUploadStatus({ coverPending: false });
          router.refresh();
        }}
      />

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

      {bulkAddOpen ? (
        <BulkAddDrawer
          collections={initialCollections}
          bookIds={[...selectedBookIds]}
          onClose={() => setBulkAddOpen(false)}
          onSuccess={() => {
            setBulkAddOpen(false);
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

function SidebarItem({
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
        'text-body-sm flex w-full items-center justify-between rounded-md px-2 py-1.5 text-left transition-colors',
        active
          ? 'bg-table-head-background text-text-primary'
          : 'text-text-secondary hover:bg-[#F9F9FB]',
      ].join(' ')}
    >
      <span className='flex items-center gap-1 truncate'>
        <span className='truncate'>{label}</span>
        {featured ? (
          <span className='text-caption text-primary border-primary rounded border px-1'>
            {COLLECTION_LABELS.featured}
          </span>
        ) : null}
      </span>
      <span className='text-caption text-text-tip ml-2 shrink-0'>{count}</span>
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
