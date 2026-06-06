'use client';
/**
 * `<BookDetailActions />` — client-side action bar for the book detail page.
 *
 * Hosts the three buttons (download / edit / delete) plus the BookFormDrawer
 * + ConfirmDialog state. Keeping the rest of the detail page as a Server
 * Component (which renders the book payload from `findBookById`) means we
 * only ship the interactive surface to the browser — the metadata grid
 * stays SSR-only.
 *
 * Delete success: pop back to `/books`. Edit success: refresh the route so
 * the metadata grid re-renders. We use `router.refresh()` rather than a
 * full reload so the server fetch re-runs but the in-memory drawer state
 * is preserved (and immediately cleared in `onSuccess`).
 *
 * Auth note: the user already passed the page-level admin gate (only
 * SUPER_ADMIN sees this component thanks to the server-side check). API
 * routes still enforce their own auth — we don't rely on a single trust
 * boundary.
 */
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import BookFormDrawer, {
  type BookFormValues,
  type CollectionOption,
} from '@/components/BookFormDrawer';
import Button from '@/components/Button';
import ConfirmDialog from '@/components/ConfirmDialog';
import { COVER_LABELS, COVER_UPLOAD_ACCEPT, type SecrecyLevel } from '@/libs/business';

export interface BookDetailActionsProps {
  bookId: string;
  title: string;
  hash: string;
  format: string;
  fileSize: number;
  fileHref: string;
  initial: BookFormValues & { secrecyLevel: SecrecyLevel };
  /** Epic B — available 书单 for the edit drawer's multi-select. */
  collections?: CollectionOption[];
  /**
   * Whether the book currently has a cover — toggles the manual-upload button
   * label between 上传封面 (none yet) and 替换封面 (overwrite). Pure cosmetic; the
   * upload endpoint is idempotent either way.
   */
  hasCover?: boolean;
}

export default function BookDetailActions({
  bookId,
  title,
  hash,
  format,
  fileSize,
  fileHref,
  initial,
  collections = [],
  hasCover = false,
}: BookDetailActionsProps) {
  const router = useRouter();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  // Manual cover upload state.
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [uploadingCover, setUploadingCover] = useState(false);
  const [coverError, setCoverError] = useState<string | null>(null);

  /**
   * Manual cover upload: POST the chosen image to the same cover endpoint the
   * auto-backfill uses (`POST /api/admin/books/:id/cover`, multipart `cover`
   * field). The server stores it under `books/cover/<hash>.<ext>`, writes
   * `coverKey`, and propagates the `cover_url` to the already-synced user-side
   * rows — so a manually-set cover shows up for end users too.
   */
  const handleCoverFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    // Reset the input so picking the same file again re-fires onChange.
    e.target.value = '';
    if (!file) return;
    if (!(COVER_UPLOAD_ACCEPT as readonly string[]).includes(file.type)) {
      setCoverError(COVER_LABELS.coverInvalidType);
      return;
    }
    setUploadingCover(true);
    setCoverError(null);
    try {
      const fd = new FormData();
      fd.set('cover', file, file.name);
      const res = await fetch(`/api/admin/books/${bookId}/cover`, { method: 'POST', body: fd });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { message?: string };
        throw new Error(body.message ?? `${COVER_LABELS.coverUploadFailed}：HTTP ${res.status}`);
      }
      setToast(COVER_LABELS.coverUploaded);
      // Re-fetch the SSR cover (presigned URL) above.
      router.refresh();
      setTimeout(() => setToast(null), 3000);
    } catch (err) {
      setCoverError(err instanceof Error ? err.message : COVER_LABELS.coverUploadFailed);
    } finally {
      setUploadingCover(false);
    }
  };

  const handleDelete = async () => {
    setDeleting(true);
    setDeleteError(null);
    try {
      const res = await fetch(`/api/admin/books/${bookId}`, { method: 'DELETE' });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { message?: string };
        throw new Error(body.message ?? `删除失败：HTTP ${res.status}`);
      }
      // Operation flow §13.1: on success, navigate away (back to the list).
      router.push('/books');
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : '删除失败');
      setDeleting(false);
    }
  };

  return (
    <>
      <div className='flex gap-2'>
        <a href={fileHref}>
          <Button variant='primary'>下载文件</Button>
        </a>
        <Button variant='secondary' onClick={() => setDrawerOpen(true)}>
          编辑
        </Button>
        {/* Manual cover upload — fallback when auto-extraction can't find an
            embedded cover. Triggers the hidden file input below. */}
        <Button
          variant='secondary'
          disabled={uploadingCover}
          onClick={() => fileInputRef.current?.click()}
        >
          {uploadingCover
            ? COVER_LABELS.uploadingCover
            : hasCover
              ? COVER_LABELS.replaceCover
              : COVER_LABELS.uploadCover}
        </Button>
        <input
          ref={fileInputRef}
          type='file'
          accept={COVER_UPLOAD_ACCEPT.join(',')}
          className='hidden'
          aria-label={hasCover ? COVER_LABELS.replaceCover : COVER_LABELS.uploadCover}
          onChange={handleCoverFileChange}
        />
        <Button variant='secondary' onClick={() => setConfirmOpen(true)}>
          删除
        </Button>
        <a href='/books'>
          <Button variant='secondary'>返回列表</Button>
        </a>
      </div>

      {coverError ? (
        <p role='alert' className='text-caption text-error mt-2'>
          {coverError}
        </p>
      ) : null}

      {toast ? (
        // SGTP §13.7 — successful save uses a toast. We don't ship a Toast
        // atom yet; an inline status line is the closest-semantic fallback.
        <p role='status' className='text-caption text-success mt-2'>
          {toast}
        </p>
      ) : null}

      <BookFormDrawer
        open={drawerOpen}
        collections={collections}
        mode={{
          kind: 'edit',
          bookId,
          readonly: { hash, format, fileSize },
          initial,
        }}
        onClose={() => setDrawerOpen(false)}
        onSuccess={() => {
          setToast('已保存');
          // Re-fetch the server-rendered metadata grid above.
          router.refresh();
          // Auto-clear the toast after a moment.
          setTimeout(() => setToast(null), 3000);
        }}
      />

      <ConfirmDialog
        open={confirmOpen}
        title='删除书目'
        message={
          <span>
            将永久删除「<b>{title}</b>」，操作不可撤销。是否继续？
          </span>
        }
        confirmLabel='确认删除'
        busy={deleting}
        error={deleteError}
        onConfirm={handleDelete}
        onCancel={() => {
          setConfirmOpen(false);
          setDeleteError(null);
        }}
      />
    </>
  );
}
