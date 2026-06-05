'use client';

import React, { useEffect, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';

import { Book } from '@/types/book';
import { useEnv } from '@/context/EnvContext';
import { useSettingsStore } from '@/store/settingsStore';
import { useBookDataStore } from '@/store/bookDataStore';
import { useLibraryStore } from '@/store/libraryStore';
import { useReaderStore } from '@/store/readerStore';
import { useSidebarStore } from '@/store/sidebarStore';
import { useGamepad } from '@/hooks/useGamepad';
import { useTranslation } from '@/hooks/useTranslation';
import { SystemSettings } from '@/types/settings';
import { parseOpenWithFiles } from '@/helpers/openWith';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { UnlistenFn } from '@tauri-apps/api/event';
import { tauriHandleClose, tauriHandleOnCloseWindow } from '@/utils/window';
import { isTauriAppPlatform } from '@/services/environment';
import { uniqueId } from '@/utils/misc';
import { throttle } from '@/utils/throttle';
import { eventDispatcher } from '@/utils/event';
import {
  closeReaderWindowOrGoToLibrary,
  ensureMainLibraryWindow,
  navigateToLibrary,
} from '@/utils/nav';
import { clearDiscordPresence } from '@/utils/discord';
import { BOOK_IDS_SEPARATOR } from '@/services/constants';
import { BookDetailModal } from '@/components/metadata';

import useBooksManager from '../hooks/useBooksManager';
import useBookShortcuts from '../hooks/useBookShortcuts';
import { shouldPromptAddToShelf } from '../utils/shelfPrompt';
import Spinner from '@/components/Spinner';
import SideBar from './sidebar/SideBar';
import Notebook from './notebook/Notebook';
import BooksGrid from './BooksGrid';
import AddToShelfAlert from './AddToShelfAlert';
import SettingsDialog from '@/components/settings/SettingsDialog';

const ReaderContent: React.FC<{ ids?: string; settings: SystemSettings }> = ({ ids, settings }) => {
  const _ = useTranslation();
  const router = useRouter();
  const searchParams = useSearchParams();
  const { envConfig, appService } = useEnv();
  const { bookKeys, dismissBook, getNextBookKey } = useBooksManager();
  const { sideBarBookKey, setSideBarBookKey } = useSidebarStore();
  const { saveSettings } = useSettingsStore();
  const { getConfig, getBookData, saveConfig } = useBookDataStore();
  const { getView, setBookKeys, getViewSettings } = useReaderStore();
  const { initViewState, getViewState, clearViewState } = useReaderStore();
  const { setBookOnShelf } = useLibraryStore();
  const { isSettingsDialogOpen, settingsDialogBookKey } = useSettingsStore();
  const [showDetailsBook, setShowDetailsBook] = useState<Book | null>(null);
  // WeRead-style "add to shelf?" gate for active close-to-library. Holds the
  // book to ask about plus a resolver that the dialog buttons call to release
  // the awaiting close handler. Null = no prompt open.
  const [shelfPrompt, setShelfPrompt] = useState<{
    book: Book;
    resolve: () => void;
  } | null>(null);
  const isInitiating = useRef(false);
  const [loading, setLoading] = useState(false);
  const [errorLoading, setErrorLoading] = useState(false);

  useBookShortcuts({ sideBarBookKey, bookKeys });
  useGamepad();

  useEffect(() => {
    if (isInitiating.current) return;

    const pathname = window.location.pathname;
    const bookIds = ids || searchParams?.get('ids') || pathname.split('/reader/')[1] || '';
    const initialIds = bookIds.split(BOOK_IDS_SEPARATOR).filter(Boolean);

    // Library guard for /reader/<id>:
    //   The URL is parsed without going through library/page's
    //   `handleOpenLastBooks` filter, so stale ids (from `lastOpenBooks`
    //   residue, bookmarks, shared links pointing at a book the current
    //   account doesn't own, or typos) reached `initViewState` and
    //   surfaced as a "Unable to open book" toast in error-loading state.
    //
    //   Bug 2 (b) of `05-20-fix-library-race-and-stale-lastopenbooks`:
    //   validate every id against `useLibraryStore.hashIndex` (O(1)
    //   per id) before touching reader state. If any id is missing we
    //   silently `router.replace('/library')` — "input an invalid URL,
    //   land on the home page" is standard web behaviour and avoids the
    //   confusing toast on a hard-refresh / external link.
    //
    //   `libraryLoaded === false` at mount is normal (library hydrates
    //   asynchronously from disk + server pull). We subscribe and re-run
    //   validation when it flips. `isInitiating.current` is set to true
    //   inside `runInit` AFTER the validation passes so that:
    //     • re-renders of this mount effect re-enter and early-return
    //       only after we've committed to a single init pass,
    //     • a `libraryLoaded` flip cannot race a second subscribe.
    let cancelled = false;
    let unsubscribe: (() => void) | null = null;

    const runInit = (): void => {
      if (cancelled || isInitiating.current) return;
      const { hashIndex } = useLibraryStore.getState();
      const allValid = initialIds.length > 0 && initialIds.every((id) => hashIndex.has(id));
      if (!allValid) {
        // Don't dispatch a toast — silent redirect matches the PRD's
        // "AC-4 silent" decision and the standard web convention of
        // "URL fell through → bounce to home".
        router.replace('/library');
        return;
      }

      isInitiating.current = true;

      const initialBookKeys = initialIds.map((id) => `${id}-${uniqueId()}`);
      setBookKeys(initialBookKeys);
      const uniqueIds = new Set<string>();
      console.log('Initialize books', initialBookKeys);
      initialBookKeys.forEach((key, index) => {
        const id = key.split('-')[0]!;
        const isPrimary = !uniqueIds.has(id);
        uniqueIds.add(id);
        if (!getViewState(key)) {
          initViewState(envConfig, id, key, isPrimary).catch((error) => {
            console.log('Error initializing book', key, error);
            setErrorLoading(true);
            eventDispatcher.dispatch('toast', {
              message: _('Unable to open book'),
              callback: async () => {
                const service = await envConfig.getAppService();
                await closeReaderWindowOrGoToLibrary(service, router);
              },
              timeout: 2000,
              type: 'error',
            });
          });
          if (index === 0) setSideBarBookKey(key);
        }
      });
    };

    const { libraryLoaded: initialLoaded } = useLibraryStore.getState();
    if (initialLoaded) {
      runInit();
    } else {
      unsubscribe = useLibraryStore.subscribe((state, prev) => {
        if (state.libraryLoaded && !prev.libraryLoaded) {
          // Unsubscribe before running init so the validation runs
          // exactly once — even if `runInit` triggers another store
          // update that would re-fire this callback.
          unsubscribe?.();
          unsubscribe = null;
          runInit();
        }
      });
    }

    return () => {
      cancelled = true;
      unsubscribe?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const handleShowBookDetails = (event: CustomEvent) => {
      setShowDetailsBook(event.detail as Book);
      return true;
    };
    eventDispatcher.onSync('show-book-details', handleShowBookDetails);

    return () => {
      eventDispatcher.offSync('show-book-details', handleShowBookDetails);
    };
  }, []);

  useEffect(() => {
    if (bookKeys && bookKeys.length > 0) {
      const settings = useSettingsStore.getState().settings;
      const lastOpenBooks = bookKeys.map((key) => key.split('-')[0]!);
      if (settings.lastOpenBooks?.toString() !== lastOpenBooks.toString()) {
        settings.lastOpenBooks = lastOpenBooks;
        saveSettings(envConfig, settings);
      }
    }

    let unlistenOnCloseWindow: Promise<UnlistenFn>;
    if (isTauriAppPlatform()) {
      unlistenOnCloseWindow = tauriHandleOnCloseWindow(handleCloseBooks);
    }
    window.addEventListener('beforeunload', handleCloseBooks);
    eventDispatcher.on('beforereload', handleCloseBooks);
    eventDispatcher.on('close-reader', handleCloseBooks);
    eventDispatcher.on('quit-app', handleCloseBooks);
    return () => {
      window.removeEventListener('beforeunload', handleCloseBooks);
      eventDispatcher.off('beforereload', handleCloseBooks);
      eventDispatcher.off('close-reader', handleCloseBooks);
      eventDispatcher.off('quit-app', handleCloseBooks);
      unlistenOnCloseWindow?.then((fn) => fn());
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bookKeys]);

  const saveBookConfig = async (bookKey: string) => {
    const config = getConfig(bookKey);
    const { book } = getBookData(bookKey) || {};
    const { isPrimary } = getViewState(bookKey) || {};
    if (isPrimary && book && config) {
      const settings = useSettingsStore.getState().settings;
      eventDispatcher.dispatch('sync-book-progress', { bookKey });
      eventDispatcher.dispatch('flush-kosync', { bookKey });
      await saveConfig(envConfig, bookKey, config, settings);
    }
  };

  const saveConfigAndCloseBook = async (bookKey: string) => {
    console.log('Closing book', bookKey);

    const viewState = getViewState(bookKey);
    if (viewState?.isPrimary && appService?.isDesktopApp) {
      await clearDiscordPresence(appService);
    }

    try {
      getView(bookKey)?.close();
      getView(bookKey)?.remove();
    } catch {
      console.info('Error closing book', bookKey);
    }
    eventDispatcher.dispatch('tts-stop', { bookKey });
    await saveBookConfig(bookKey);
    clearViewState(bookKey);
  };

  const navigateBackToLibrary = () => {
    navigateToLibrary(router, '', undefined, true);
  };

  const navigateBackToShelf = () => {
    navigateToLibrary(router, 'shelf=1', undefined, true);
  };

  const saveSettingsAndGoToLibrary = () => {
    saveSettings(envConfig, settings);
    navigateBackToLibrary();
  };

  const handleCloseBooks = throttle(async () => {
    const settings = useSettingsStore.getState().settings;
    await Promise.all(bookKeys.map(async (key) => await saveConfigAndCloseBook(key)));
    await saveSettings(envConfig, settings);
  }, 200);

  // WeRead-style gate: on an ACTIVE close-to-library (user taps the close
  // button or back-to-library arrow), if the open book is not yet on the
  // user's shelf, ask whether to add it before proceeding. Resolves
  // immediately when there is nothing to ask (already on shelf / no book /
  // multiple books open). This is deliberately NOT wired into
  // `handleCloseBooks` — that path is shared by beforeunload / quit-app /
  // window-close, where a blocking dialog would hang the app teardown.
  const maybePromptAddToShelf = (): Promise<void> => {
    // Only ask when a single book is open; a split view has no single subject.
    if (bookKeys.length !== 1) return Promise.resolve();
    const book = getBookData(bookKeys[0]!)?.book;
    if (!book || !shouldPromptAddToShelf(book)) return Promise.resolve();
    return new Promise<void>((resolve) => {
      setShelfPrompt({ book, resolve });
    });
  };

  const handleAddToShelfFromPrompt = async () => {
    if (!shelfPrompt) return;
    const { book, resolve } = shelfPrompt;
    setShelfPrompt(null);
    try {
      // Clock read lives here in the handler, not in the store action.
      await setBookOnShelf(envConfig, book, true, Date.now());
    } catch (err) {
      console.warn('[shelf] failed to add book to shelf', err);
    }
    resolve();
  };

  const handleSkipAddToShelfFromPrompt = () => {
    if (!shelfPrompt) return;
    const { resolve } = shelfPrompt;
    setShelfPrompt(null);
    resolve();
  };

  // Shared active-close-to-X flow: prompt add-to-shelf, tear down the open
  // book(s), then run `navigate` (书库 home or 书架). The Tauri non-main-window
  // path closes the window and ensures the main library window instead.
  const handleCloseBooksAndNavigate = async (navigate: () => void) => {
    await maybePromptAddToShelf();
    handleCloseBooks();
    if (isTauriAppPlatform()) {
      const currentWindow = getCurrentWindow();
      if (currentWindow.label === 'main') {
        navigate();
      } else {
        if (appService) {
          await ensureMainLibraryWindow(appService);
        }
        currentWindow.close();
      }
    } else {
      navigate();
    }
  };

  const handleCloseBooksToLibrary = () => handleCloseBooksAndNavigate(navigateBackToLibrary);
  const handleCloseBooksToShelf = () => handleCloseBooksAndNavigate(navigateBackToShelf);

  const handleCloseBook = async (bookKey: string) => {
    // Active close via the header close button — prompt for the shelf first
    // (only when this is the last open book; otherwise the gate no-ops).
    await maybePromptAddToShelf();
    saveConfigAndCloseBook(bookKey);
    if (sideBarBookKey === bookKey) {
      setSideBarBookKey(getNextBookKey(sideBarBookKey));
    }
    dismissBook(bookKey);
    if (bookKeys.filter((key) => key !== bookKey).length == 0) {
      const openWithFiles = (await parseOpenWithFiles(appService)) || [];
      if (appService?.hasWindow) {
        if (openWithFiles.length > 0) {
          tauriHandleOnCloseWindow(handleCloseBooks);
          return await tauriHandleClose();
        }
        const currentWindow = getCurrentWindow();
        if (currentWindow.label.startsWith('reader')) {
          return await currentWindow.close();
        }
      }
      saveSettingsAndGoToLibrary();
    }
  };

  if (!bookKeys || bookKeys.length === 0) return null;
  const bookData = getBookData(bookKeys[0]!);
  const viewSettings = getViewSettings(bookKeys[0]!);
  if (!bookData || !bookData.book || !bookData.bookDoc || !viewSettings) {
    setTimeout(() => setLoading(true), 200);
    return (
      loading &&
      !errorLoading && (
        <div className='hero hero-content full-height'>
          <Spinner loading={true} />
        </div>
      )
    );
  }

  return (
    <div className='reader-content full-height flex'>
      <SideBar />
      <BooksGrid
        bookKeys={bookKeys}
        onCloseBook={handleCloseBook}
        onGoToLibrary={handleCloseBooksToLibrary}
        onGoToShelf={handleCloseBooksToShelf}
      />
      {isSettingsDialogOpen && <SettingsDialog bookKey={settingsDialogBookKey} />}
      <Notebook />
      {showDetailsBook && (
        <BookDetailModal
          isOpen={!!showDetailsBook}
          book={showDetailsBook}
          onClose={() => setShowDetailsBook(null)}
        />
      )}
      {shelfPrompt && (
        <AddToShelfAlert
          bookTitle={shelfPrompt.book.title}
          onAdd={handleAddToShelfFromPrompt}
          onSkip={handleSkipAddToShelfFromPrompt}
        />
      )}
    </div>
  );
};

export default ReaderContent;
