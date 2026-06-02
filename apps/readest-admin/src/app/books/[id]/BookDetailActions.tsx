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
import { useState } from 'react';
import BookFormDrawer, {
  type BookFormValues,
  type CollectionOption,
} from '@/components/BookFormDrawer';
import Button from '@/components/Button';
import ConfirmDialog from '@/components/ConfirmDialog';
import type { SecrecyLevel } from '@/libs/business';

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
}: BookDetailActionsProps) {
  const router = useRouter();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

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
        <Button variant='secondary' onClick={() => setConfirmOpen(true)}>
          删除
        </Button>
        <a href='/books'>
          <Button variant='secondary'>返回列表</Button>
        </a>
      </div>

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
