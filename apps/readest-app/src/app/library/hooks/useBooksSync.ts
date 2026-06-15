import { useCallback, useEffect, useRef } from 'react';
import { Book } from '@/types/book';
import { useSync } from '@/hooks/useSync';
import { useEnv } from '@/context/EnvContext';
import { useAuth } from '@/context/AuthContext';
import { useLibraryStore } from '@/store/libraryStore';
import { useTranslation } from '@/hooks/useTranslation';
import { SYNC_BOOKS_INTERVAL_SEC } from '@/services/constants';
import { throttle } from '@/utils/throttle';
import { debounce } from '@/utils/debounce';
import { eventDispatcher } from '@/utils/event';
import { fetchWithAuth } from '@/utils/fetch';
import { isExcludedFromSync } from '@/utils/ocr';
import { isImportEnabled } from '@/helpers/import';

export const useBooksSync = () => {
  const _ = useTranslation();
  const { user } = useAuth();
  const { appService } = useEnv();
  const { library, isSyncing, libraryLoaded } = useLibraryStore();
  const { setLibrary, setIsSyncing, setSyncProgress } = useLibraryStore();
  const { useSyncInited, syncedBooks, syncBooks, lastSyncedAtBooks } = useSync();
  const isPullingRef = useRef(false);
  // Per-user guard for the registry self-report (POST /api/user/registry).
  // The endpoint is idempotent server-side via `onConflict: 'user_no'`, but
  // we still fire only once per *user* session so we don't pile up identical
  // upserts behind every effect re-run. Keyed by `userNo` (not a boolean) so
  // a logout/login switch within the same React mount lifetime still triggers
  // a self-report for the new identity — important for the admin user-switcher
  // and post-refresh-failure re-login flows.
  const registryReportedForRef = useRef<string | null>(null);

  const getNewBooks = useCallback(() => {
    if (!user) return {};
    const library = useLibraryStore.getState().library;
    const newBooks = library.filter(
      (book) =>
        // task 06-15-pdf-ocr-searchable (PR2, Decision 8): a scanned-PDF
        // "processing" placeholder is client-local only — never push it to the
        // books table / sync. It either transfers into a NEW book once OCR
        // finishes, or is degraded (ocrStatus cleared) on failure, at which
        // point this filter stops excluding it.
        !isExcludedFromSync(book) &&
        (!book.syncedAt ||
          lastSyncedAtBooks < book.updatedAt ||
          lastSyncedAtBooks < (book.deletedAt ?? 0)),
    );
    return {
      books: newBooks,
      lastSyncedAt: lastSyncedAtBooks,
    };
  }, [user, lastSyncedAtBooks]);

  const pullLibrary = useCallback(
    async (fullRefresh = false, verbose = false) => {
      if (!user) return;
      if (isPullingRef.current) return;
      try {
        isPullingRef.current = true;
        const library = useLibraryStore.getState().library;
        const since = (libraryLoaded && library.length === 0) || fullRefresh ? 0 : undefined;
        const syncedBooksCount = await syncBooks([], 'pull', since);
        if (verbose) {
          eventDispatcher.dispatch('toast', {
            type: 'info',
            message: _('{{count}} book(s) synced', { count: syncedBooksCount }),
          });
        }
      } finally {
        isPullingRef.current = false;
      }
    },
    [_, user, libraryLoaded, syncBooks],
  );

  // eslint-disable-next-line react-hooks/exhaustive-deps
  const handleAutoSync = useCallback(
    throttle(
      async () => {
        if (isPullingRef.current) return;
        const newBooks = getNewBooks();
        if (!newBooks.lastSyncedAt) return;
        isPullingRef.current = true;
        try {
          await syncBooks(newBooks.books, 'both');
        } finally {
          isPullingRef.current = false;
        }
      },
      SYNC_BOOKS_INTERVAL_SEC * 1000,
      { emitLast: true },
    ),
    [syncBooks],
  );

  useEffect(() => {
    if (!user) return;
    if (isPullingRef.current) return;
    handleAutoSync();
  }, [user, library, handleAutoSync]);

  const pushLibrary = useCallback(async () => {
    if (!user) return;
    // Service-layer safety net for readonly deployments. The auto-push
    // call sites in `library/page.tsx` are dead-code-pathed once import
    // is disabled (no books reach `pushLibrary` from upload flows), but
    // dev-tools / future callers must not reopen the door.
    if (!isImportEnabled()) {
      console.warn('[import] disabled — pushLibrary ignored');
      return;
    }
    const newBooks = getNewBooks();
    if (newBooks.lastSyncedAt) {
      await syncBooks(newBooks?.books, 'push');
    }
  }, [user, syncBooks, getNewBooks]);

  useEffect(() => {
    if (!user || !useSyncInited || !libraryLoaded) return;
    // Fire-and-forget self-report so the Supabase `user_registry` row for
    // this user gets refreshed before the first pull. The P2 sync-worker
    // reads `user_registry` to pick fan-out targets; missing rows mean
    // the user is invisible to fan-out until the next session. Failures
    // are swallowed (warn-only) — we never block library load on this.
    if (registryReportedForRef.current !== user.userNo) {
      registryReportedForRef.current = user.userNo;
      fetchWithAuth('/api/user/registry', { method: 'POST' }).catch((err) => {
        console.warn('[registry] self-report failed', err);
      });
    }
    pullLibrary();
  }, [user, useSyncInited, libraryLoaded, pullLibrary]);

  const updateLibrary = useCallback(async () => {
    if (!syncedBooks?.length) return;

    // Process old books first so that when we update the library the order is preserved
    syncedBooks.sort((a, b) => a.updatedAt - b.updatedAt);
    const bookHashesInSynced = new Set(syncedBooks.map((book) => book.hash));
    const liveLibrary = useLibraryStore.getState().library;
    const oldBooks = liveLibrary.filter((book) => bookHashesInSynced.has(book.hash));
    const oldBooksNeedsDownload = oldBooks.filter((book) => {
      return !book.deletedAt && book.uploadedAt && !book.coverDownloadedAt;
    });

    const processOldBook = async (oldBook: Book) => {
      const matchingBook = syncedBooks.find((newBook) => newBook.hash === oldBook.hash);
      if (matchingBook) {
        const mergedBook =
          matchingBook.updatedAt >= oldBook.updatedAt
            ? { ...oldBook, ...matchingBook, syncedAt: Date.now() }
            : { ...matchingBook, ...oldBook, syncedAt: Date.now() };
        // B4a: regenerate coverImageUrl AFTER the merge so the synced
        // platform cover_url (now on mergedBook.coverUrl) is visible to
        // generateCoverImageUrl. It returns the local blob only when a real,
        // non-empty local cover exists; otherwise it returns coverUrl so the
        // library shows the real platform cover instead of an empty blob.
        if (!matchingBook.deletedAt && matchingBook.uploadedAt) {
          mergedBook.coverImageUrl = await appService?.generateCoverImageUrl(mergedBook);
        }
        return mergedBook;
      }
      return oldBook;
    };

    const oldBooksBatchSize = 100;
    for (let i = 0; i < oldBooksNeedsDownload.length; i += oldBooksBatchSize) {
      const batch = oldBooksNeedsDownload.slice(i, i + oldBooksBatchSize);
      await appService?.downloadBookCovers(batch);
    }

    const updatedLibrary = await Promise.all(liveLibrary.map(processOldBook));
    setLibrary(updatedLibrary);
    appService?.saveLibraryBooks(updatedLibrary);

    const bookHashesInLibrary = new Set(updatedLibrary.map((book) => book.hash));
    const newBooks = syncedBooks.filter(
      (newBook) =>
        !bookHashesInLibrary.has(newBook.hash) && newBook.uploadedAt && !newBook.deletedAt,
    );

    const processNewBook = async (newBook: Book) => {
      // B4a: generateCoverImageUrl returns the local cover blob only when a
      // real, non-empty local cover file exists (e.g. a download just succeeded
      // above); otherwise it returns the synced platform cover_url
      // (newBook.coverUrl, set by transformBookFromDB) so admin-synced books
      // that have no local cover still render their real cover.
      newBook.coverImageUrl = await appService?.generateCoverImageUrl(newBook);
      newBook.syncedAt = Date.now();
      updatedLibrary.push(newBook);
    };

    if (newBooks.length > 0) {
      setIsSyncing(true);
    }
    try {
      const batchSize = 10;
      for (let i = 0; i < newBooks.length; i += batchSize) {
        const batch = newBooks.slice(i, i + batchSize);
        await appService?.downloadBookCovers(batch);
        await Promise.all(batch.map(processNewBook));
        const progress = Math.min((i + batchSize) / newBooks.length, 1);
        setSyncProgress(progress);
        setLibrary([...updatedLibrary]);
        appService?.saveLibraryBooks(updatedLibrary);
      }
    } catch (err) {
      console.error('Error updating new books:', err);
    } finally {
      if (newBooks.length > 0) {
        setIsSyncing(false);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [syncedBooks]);

  // eslint-disable-next-line react-hooks/exhaustive-deps
  const debouncedUpdateLibrary = useCallback(
    debounce(() => updateLibrary(), 10000),
    [updateLibrary],
  );

  useEffect(() => {
    // Defer processing synced books until the library has been loaded from
    // disk. Otherwise updateLibrary runs against an empty `library`
    // closure, treats every synced book as new, and the resulting
    // `setLibrary([only sync books])` can race with initLibrary's
    // `setLibrary([disk books])` — the empty-merged save can land on disk
    // afterwards and overwrite the loaded snapshot. The synced books stay
    // queued in `syncedBooks` state; this effect re-fires when
    // libraryLoaded flips to true and processes them then.
    if (!libraryLoaded) return;
    if (isSyncing) {
      debouncedUpdateLibrary();
    } else {
      updateLibrary();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [syncedBooks, updateLibrary, debouncedUpdateLibrary, libraryLoaded]);

  return { pullLibrary, pushLibrary };
};
