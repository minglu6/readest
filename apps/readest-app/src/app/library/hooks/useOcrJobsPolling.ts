import { useCallback, useEffect, useRef } from 'react';

import { Book } from '@/types/book';
import { useEnv } from '@/context/EnvContext';
import { useAuth } from '@/context/AuthContext';
import { useLibraryStore } from '@/store/libraryStore';
import { useTranslation } from '@/hooks/useTranslation';
import { buildBookLookupIndex } from '@/services/bookService';
import { getAPIBaseUrl } from '@/services/environment';
import { eventDispatcher } from '@/utils/event';
import { fetchWithAuth } from '@/utils/fetch';
import { getOcrPlaceholderHashes, reconcileOcrJob, type OcrJobStatusResult } from '@/utils/ocr';

/**
 * task 06-15-pdf-ocr-searchable (PR2c): drive scanned-PDF OCR placeholders to
 * their terminal state by polling `ocr_jobs` (via the service-role
 * `/api/ocr/status` route — the browser never reads the table directly).
 *
 * Cadence / activation:
 *   - Deliberately NOT hung off `/sync` (a books LWW channel with unrelated
 *     semantics). A small standalone interval, active ONLY while the library
 *     holds at least one 'processing' placeholder, so a steady-state library
 *     issues zero OCR requests.
 *
 * Per tick, for each placeholder:
 *   - done  → download the OCR'd temp file, feed it back through importBook
 *             (recomputes hash, re-opens → searchable, creates the NEW book,
 *             uploads to its real key, writes books/files, enters sync), then
 *             delete the local placeholder (it never reached the books table).
 *   - failed→ clear the placeholder marker to 'failed': the original scanned
 *             file is already on disk, so the book becomes readable + syncable
 *             (degraded, not searchable) without a re-import.
 */
const OCR_POLL_INTERVAL_MS = 12_000;

export const useOcrJobsPolling = () => {
  const _ = useTranslation();
  const { user } = useAuth();
  const { envConfig } = useEnv();
  const { library, libraryLoaded } = useLibraryStore();
  // Re-entrancy guard: a single tick can take a while (download + re-import +
  // upload), so never let a second tick overlap the first.
  const isProcessingRef = useRef(false);

  const promotePlaceholder = useCallback(
    async (placeholder: Book, resultKey: string) => {
      const appService = await envConfig.getAppService();
      // Snapshot the placeholder's original identity BEFORE re-import. The OCR'd
      // PDF carries the SAME title/author metadata, so importBook's metaHash
      // dedup may promote the placeholder IN PLACE (mutating its hash + clearing
      // ocrStatus, and removing the old scanned dir itself). We must distinguish
      // that from the brand-new-book case to avoid deleting the promoted book.
      const originalHash = placeholder.hash;

      // Download the OCR'd PDF to a transient Cache file.
      const file = await appService.downloadOcrResultFile(resultKey);
      // Re-import: hash is recomputed from the OCR'd bytes (different file →
      // different hash than the scanned original), and the re-open sees a real
      // text layer so it is NOT flagged scanned again. The resulting book carries
      // no ocrStatus and is a normal, readable, syncable, searchable book.
      const live = useLibraryStore.getState().library;
      const lookupIndex = buildBookLookupIndex(live);
      const newBook = await appService.importBook(file, live, { lookupIndex });
      if (!newBook) {
        throw new Error('OCR re-import produced no book');
      }

      // Did importBook reuse the placeholder object rather than create a new
      // entry? Two ways this happens: a metaHash match (importBook migrates the
      // placeholder's hash to the OCR hash + clears ocrStatus + removes the old
      // dir), OR the OCR'd file hashing back to the original scanned hash (the
      // exact-hash branch — the new searchable file already overwrote the same
      // dir). In BOTH cases the placeholder object IS the promoted book; there is
      // no separate row to delete and deleting `originalHash` would wrongly
      // remove the promoted book itself. We must still clear any lingering
      // 'processing' marker (the exact-hash branch does not touch ocrStatus) so
      // the book becomes readable/syncable.
      const reusedPlaceholder = newBook === placeholder || newBook.hash === originalHash;
      const afterImport = useLibraryStore.getState().library;
      if (reusedPlaceholder) {
        if (newBook.ocrStatus) {
          newBook.ocrStatus = undefined;
        }
        useLibraryStore.getState().setLibrary([...afterImport]);
        await appService.saveLibraryBooks(useLibraryStore.getState().library);
      } else {
        // Distinct new book (different hash): drop the placeholder's local dir
        // and swap it out of the library.
        const original = afterImport.find((b) => b.hash === originalHash);
        if (original) {
          await appService.cleanupOcrPlaceholder(original);
        }
        const nextLibrary = afterImport.filter((b) => b.hash !== originalHash);
        useLibraryStore.getState().setLibrary(nextLibrary);
        await appService.saveLibraryBooks(nextLibrary);
      }

      // Upload the new book to its real key + let it enter sync (it is a normal
      // book now, so getNewBooks no longer excludes it).
      try {
        await appService.uploadBook(newBook);
        const stored = useLibraryStore.getState().getBookByHash(newBook.hash);
        if (stored) {
          await useLibraryStore.getState().updateBook(envConfig, stored);
        }
      } catch (err) {
        // Non-fatal: the searchable book is already local + readable; a later
        // manual/auto upload can still push it.
        console.warn('[ocr] uploading promoted book failed', err);
      }

      eventDispatcher.dispatch('toast', {
        type: 'success',
        timeout: 3000,
        message: _('PDF is now searchable: {{title}}', { title: newBook.title }),
      });
    },
    [_, envConfig],
  );

  const degradePlaceholder = useCallback(
    async (placeholder: Book) => {
      // OCR gave up: clear 'processing' → 'failed'. The original scanned file is
      // already on disk, so the book becomes readable (gate lifts) and syncable
      // (getNewBooks stops excluding it) without re-importing anything.
      const latest = useLibraryStore.getState().getBookByHash(placeholder.hash) ?? placeholder;
      const degraded: Book = { ...latest, ocrStatus: 'failed', updatedAt: Date.now() };
      await useLibraryStore.getState().updateBook(envConfig, degraded);
      eventDispatcher.dispatch('toast', {
        type: 'warning',
        timeout: 4000,
        message: _('Could not make this PDF searchable: {{title}}', { title: degraded.title }),
      });
    },
    [_, envConfig],
  );

  const poll = useCallback(async () => {
    if (!user) return;
    if (isProcessingRef.current) return;
    const live = useLibraryStore.getState().library;
    const hashes = getOcrPlaceholderHashes(live);
    if (hashes.length === 0) return;

    isProcessingRef.current = true;
    try {
      // Resolve through getAPIBaseUrl() like every other API call (storage/sync):
      // a hardcoded '/api/...' only works in web dev mode — native + web prod
      // serve the API from a remote base URL.
      const response = await fetchWithAuth(`${getAPIBaseUrl()}/ocr/status`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bookHashes: hashes }),
      });
      const { jobs }: { jobs: OcrJobStatusResult[] } = await response.json();
      const jobByHash = new Map(jobs.map((job) => [job.bookHash, job]));

      for (const hash of hashes) {
        // Re-read the placeholder each iteration — an earlier promotion in this
        // same tick may have already mutated the library.
        const placeholder = useLibraryStore.getState().getBookByHash(hash);
        if (!placeholder || placeholder.ocrStatus !== 'processing') continue;
        const action = reconcileOcrJob(jobByHash.get(hash));
        try {
          if (action.kind === 'promote') {
            await promotePlaceholder(placeholder, action.resultKey);
          } else if (action.kind === 'degrade') {
            await degradePlaceholder(placeholder);
          }
        } catch (err) {
          // One placeholder failing must not abort the others — it stays
          // 'processing' and is retried next tick.
          console.error('[ocr] reconciling placeholder failed', hash, err);
        }
      }
    } catch (err) {
      console.warn('[ocr] status poll failed', err);
    } finally {
      isProcessingRef.current = false;
    }
  }, [user, promotePlaceholder, degradePlaceholder]);

  // Whether to keep an interval alive at all. Recomputed on every library
  // change so the interval is torn down the moment the last placeholder is
  // resolved, and (re)armed when a new scanned import appears.
  const hasPlaceholders = libraryLoaded && getOcrPlaceholderHashes(library).length > 0;

  useEffect(() => {
    if (!user || !hasPlaceholders) return;
    // Kick once immediately so a freshly imported placeholder doesn't wait a
    // full interval, then poll on a steady cadence.
    poll();
    const interval = setInterval(poll, OCR_POLL_INTERVAL_MS);
    return () => clearInterval(interval);
  }, [user, hasPlaceholders, poll]);
};

export default useOcrJobsPolling;
