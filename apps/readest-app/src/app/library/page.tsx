'use client';

import clsx from 'clsx';
import * as React from 'react';
import { MdChevronRight } from 'react-icons/md';
import { IoMdCloseCircle } from 'react-icons/io';
import { PiBooks } from 'react-icons/pi';
import { useState, useRef, useEffect, Suspense, useCallback } from 'react';
import { ReadonlyURLSearchParams, useSearchParams } from 'next/navigation';

import { Book } from '@/types/book';
import { AppService, DeleteAction } from '@/types/system';
import { buildBookLookupIndex } from '@/services/bookService';
import { navigateToLibrary, navigateToReader, showReaderWindow } from '@/utils/nav';
import { formatAuthors, formatTitle, getPrimaryLanguage, listFormater } from '@/utils/book';
import { getImportErrorMessage } from '@/services/errors';
import { eventDispatcher } from '@/utils/event';
import { ProgressPayload } from '@/utils/transfer';
import { throttle } from '@/utils/throttle';
import { transferManager } from '@/services/transferManager';
import { getDirPath, getFilename, joinPaths } from '@/utils/path';
import { parseOpenWithFiles } from '@/helpers/openWith';
import { isImportEnabled } from '@/helpers/import';
import { isTauriAppPlatform, isWebAppPlatform } from '@/services/environment';
import { checkForAppUpdates, checkAppReleaseNotes } from '@/helpers/updater';
import { ENABLE_NATIVE_DOWNLOADS } from '@/services/featureFlags';
import { impactFeedback } from '@tauri-apps/plugin-haptics';
import { getCurrentWebview } from '@tauri-apps/api/webview';

import { useEnv } from '@/context/EnvContext';
import { useAuth } from '@/context/AuthContext';
import { useThemeStore } from '@/store/themeStore';
import { useTranslation } from '@/hooks/useTranslation';
import { useLibraryStore } from '@/store/libraryStore';
import { useSettingsStore } from '@/store/settingsStore';
import { useResponsiveSize } from '@/hooks/useResponsiveSize';
import { usePullToRefresh } from '@/hooks/usePullToRefresh';
import { useTheme } from '@/hooks/useTheme';
import { useUICSS } from '@/hooks/useUICSS';
import { useDemoBooks } from './hooks/useDemoBooks';
import { useBooksSync } from './hooks/useBooksSync';
import { useScheduledSync } from './hooks/useScheduledSync';
import { useOcrJobsPolling } from './hooks/useOcrJobsPolling';
import { useCollectionFollows } from './hooks/useCollectionFollows';
import { useOPDSSubscriptions } from '@/hooks/useOPDSSubscriptions';
import { useBookDataStore } from '@/store/bookDataStore';
import { useTransferStore } from '@/store/transferStore';
import { useScreenWakeLock } from '@/hooks/useScreenWakeLock';
import { useAppUrlIngress } from '@/hooks/useAppUrlIngress';
import { useOpenWithBooks } from '@/hooks/useOpenWithBooks';
import { useOpenAnnotationLink } from '@/hooks/useOpenAnnotationLink';
import { useKeyDownActions } from '@/hooks/useKeyDownActions';
import { SelectedFile, useFileSelector } from '@/hooks/useFileSelector';
import { lockScreenOrientation, selectDirectory } from '@/utils/bridge';
import { requestStoragePermission } from '@/utils/permission';
import { SUPPORTED_BOOK_EXTS } from '@/services/constants';
import {
  tauriHandleClose,
  tauriHandleSetAlwaysOnTop,
  tauriHandleToggleFullScreen,
  tauriQuitApp,
} from '@/utils/window';

import { LibraryGroupByType } from '@/types/settings';
import { BookMetadata } from '@/libs/document';
import { AboutWindow } from '@/components/AboutWindow';
import { KeyboardShortcutsHelp } from '@/components/KeyboardShortcutsHelp';
import { BookDetailModal } from '@/components/metadata';
import { UpdaterWindow } from '@/components/UpdaterWindow';
import { CatalogDialog } from './components/OPDSDialog';
import { MigrateDataWindow } from './components/MigrateDataWindow';
import { BackupWindow } from './components/BackupWindow';
import { useDragDropImport } from './hooks/useDragDropImport';
import { useTransferQueue } from '@/hooks/useTransferQueue';
import { useAppRouter } from '@/hooks/useAppRouter';
import { Toast } from '@/components/Toast';
import {
  bookOnShelf,
  createBookGroups,
  deriveDiscoveryRails,
  ensureLibraryGroupByType,
  ensureReadingStatusFilter,
  findGroupById,
  getBreadcrumbs,
  shouldShowDiscovery,
} from './utils/libraryUtils';
import DiscoveryHeader from './components/DiscoveryHeader';
import LibraryHero from './components/LibraryHero';
import Spinner from '@/components/Spinner';
import LibraryHeader from './components/LibraryHeader';
import ShelfHeader from './components/ShelfHeader';
import Bookshelf from './components/Bookshelf';
import LibraryEmptyState from './components/LibraryEmptyState';
import LibrarySkeleton from './components/LibrarySkeleton';
import GroupHeader from './components/GroupHeader';
import useShortcuts from '@/hooks/useShortcuts';
import { useReplicaPull } from '@/hooks/useReplicaPull';
import DropIndicator from '@/components/DropIndicator';
import SettingsDialog from '@/components/settings/SettingsDialog';
import ModalPortal from '@/components/ModalPortal';
import TransferQueuePanel from './components/TransferQueuePanel';

// Stable empty set passed to the Bookshelf when the discovery rails are hidden
// (search / filter / shelf views): the grid then shows the full catalog with no
// exclusions. Module-scope so its identity never changes — feeding a fresh
// `new Set()` each render would needlessly bust the grid's filter memo.
const EMPTY_DISCOVERY_HASHES: ReadonlySet<string> = new Set<string>();

const LibraryPageWithSearchParams = () => {
  const searchParams = useSearchParams();
  return <LibraryPageContent searchParams={searchParams} />;
};

const LibraryPageContent = ({ searchParams }: { searchParams: ReadonlyURLSearchParams | null }) => {
  const router = useAppRouter();
  const { envConfig, appService } = useEnv();
  const { token, user } = useAuth();
  const {
    library: libraryBooks,
    isSyncing,
    syncProgress,
    updateBook,
    updateBooks,
    setLibrary,
    getGroupId,
    getGroupName,
    checkOpenWithBooks,
    checkLastOpenBooks,
    setCheckOpenWithBooks,
    setCheckLastOpenBooks,
  } = useLibraryStore();
  const _ = useTranslation();
  const { selectFiles } = useFileSelector(appService, _);
  const { safeAreaInsets: insets, isRoundedWindow } = useThemeStore();
  const { clearBookData } = useBookDataStore();
  const { settings, setSettings, saveSettings } = useSettingsStore();
  const { isSettingsDialogOpen, setSettingsDialogOpen } = useSettingsStore();
  const { isTransferQueueOpen } = useTransferStore();

  // Library page pulls user replicas (dictionaries, custom fonts,
  // background textures, OPDS catalogs, bundled settings). Deferred
  // 10s; module-scoped dedup means a later navigation to the reader
  // won't re-pull the same kind.
  useReplicaPull({
    kinds: ['dictionary', 'font', 'texture', 'opds_catalog', 'settings'],
  });
  const [showCatalogManager, setShowCatalogManager] = useState(
    searchParams?.get('opds') === 'true',
  );
  const [loading, setLoading] = useState(false);
  const [libraryLoaded, setLibraryLoaded] = useState(false);
  const [isSelectMode, setIsSelectMode] = useState(false);
  const [isSelectAll, setIsSelectAll] = useState(false);
  const [isSelectNone, setIsSelectNone] = useState(false);
  const [showDetailsBook, setShowDetailsBook] = useState<Book | null>(null);
  const [currentGroupPath, setCurrentGroupPath] = useState<string | undefined>(undefined);
  const [currentSeriesAuthorGroup, setCurrentSeriesAuthorGroup] = useState<{
    groupBy: typeof LibraryGroupByType.Series | typeof LibraryGroupByType.Author;
    groupName: string;
  } | null>(null);
  const [booksTransferProgress, setBooksTransferProgress] = useState<{
    [key: string]: number | null;
  }>({});
  const [pendingNavigationBookIds, setPendingNavigationBookIds] = useState<string[] | null>(null);
  // Hashes of the catalog books rendered in the discovery rails. Computed HERE
  // (not reported back from DiscoveryHeader's effect) from the SAME pure
  // `deriveDiscoveryRails` the header renders, so the page and the rails share
  // one de-dup result. Computing it on the page avoids a chicken-and-egg loop:
  // the header lives inside the Bookshelf's Virtuoso `Header`, which only renders
  // when the grid has items — so deriving the exclusion set from the header's
  // mount made the set (and thus the grid) depend on the very component the grid
  // gates. Deriving it straight from `libraryBooks` makes the set correct on the
  // first render and independent of the header mounting. The grid uses it (in the
  // default browse) to drop books already shown above — no cross-region dupes.
  const discoveryHashes = React.useMemo(
    () =>
      deriveDiscoveryRails(libraryBooks.filter((book) => !book.deletedAt && !book.isUserImported))
        .renderedHashes,
    [libraryBooks],
  );
  const isInitiating = useRef(false);

  const iconSize = useResponsiveSize(18);
  const viewSettings = settings.globalViewSettings;
  const demoBooks = useDemoBooks();
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const handleScrollerRef = useCallback((el: HTMLDivElement | null) => {
    scrollRef.current = el;
  }, []);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const pageRef = useRef<HTMLDivElement>(null);

  const getScrollKey = (group: string) => `library-scroll-${group || 'all'}`;

  const saveScrollPosition = (group: string) => {
    if (scrollRef.current) {
      sessionStorage.setItem(getScrollKey(group), scrollRef.current.scrollTop.toString());
    }
  };

  const restoreScrollPosition = useCallback((group: string) => {
    const savedPosition = sessionStorage.getItem(getScrollKey(group));
    if (savedPosition && scrollRef.current) {
      scrollRef.current.scrollTop = parseInt(savedPosition, 10);
    }
  }, []);

  useTheme({ systemUIVisible: true, appThemeColor: 'base-200' });
  useUICSS();

  useAppUrlIngress();
  useOpenWithBooks();
  useOpenAnnotationLink();
  useTransferQueue(libraryLoaded);

  const { pullLibrary, pushLibrary } = useBooksSync();
  const { checkOPDSSubscriptions } = useOPDSSubscriptions();
  const { isDragging } = useDragDropImport();
  const { followedNames, toggleFollow: handleToggleFollow } = useCollectionFollows();

  // Periodic + on-visibility sync. Pass `null` when no user is signed in
  // so the listener / interval are not registered at all.
  useScheduledSync(user ? () => pullLibrary() : null);

  // task 06-15-pdf-ocr-searchable (PR2c): poll ocr_jobs for any scanned-PDF
  // placeholder and promote (done) / degrade (failed) it. Self-gating — only
  // runs while a 'processing' placeholder exists in the library.
  useOcrJobsPolling();

  usePullToRefresh(
    scrollRef,
    async () => {
      await pullLibrary(false, true);
      checkOPDSSubscriptions(true);
    },
    async () => {
      await pullLibrary(true, true);
      checkOPDSSubscriptions(true);
    },
  );
  useScreenWakeLock(settings.screenWakeLock);

  useShortcuts({
    onToggleFullscreen: async () => {
      if (isTauriAppPlatform()) {
        await tauriHandleToggleFullScreen();
      }
    },
    onCloseWindow: async () => {
      if (isTauriAppPlatform()) {
        await tauriHandleClose();
      }
    },
    onQuitApp: async () => {
      if (isTauriAppPlatform()) {
        await tauriQuitApp();
      }
    },
    onOpenFontLayoutSettings: () => {
      setSettingsDialogOpen(true);
    },
    onOpenBooks: () => {
      handleImportBooksFromFiles();
    },
  });

  useEffect(() => {
    sessionStorage.setItem('lastLibraryParams', searchParams?.toString() || '');
  }, [searchParams]);

  // Strip the empty `group=` param that `handleLibraryNavigation` sets as a
  // workaround for a Next.js 16.2 static-export regression (see the NOTE
  // above `handleLibraryNavigation` for full context). This effect runs
  // after the router.replace() has committed, so React has already
  // re-rendered with the new (empty) group state; we're only rewriting the
  // URL cosmetically via window.history.replaceState — Next.js' patched
  // replaceState will pick up the new canonical URL without triggering
  // another navigation.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (searchParams?.get('group') !== '') return;
    const url = new URL(window.location.href);
    url.searchParams.delete('group');
    const cleanHref = `${url.pathname}${url.search}${url.hash}`;
    window.history.replaceState(null, '', cleanHref);
  }, [searchParams]);

  // Unified navigation function that handles scroll position and direction.
  // Workaround for a Next.js 16.2 static-export regression: navigating to a
  // same-pathname URL with an empty search string causes `router.replace()`
  // to silently no-op (e.g. `/library?group=foo` -> `/library`), which broke
  // the breadcrumb "All" button. By always calling `params.set('group',
  // targetGroup)` — including when `targetGroup` is an empty string — the
  // resulting URL becomes `/library?group=` instead of `/library`, which
  // Next.js does commit. The trailing empty `group=` is stripped via a
  // cleanup effect below (purely cosmetic URL rewrite). See
  // https://github.com/readest/readest/issues/3782.
  const handleLibraryNavigation = useCallback(
    (targetGroup: string) => {
      const currentGroup = searchParams?.get('group') || '';

      // Save current scroll position BEFORE navigation
      saveScrollPosition(currentGroup);

      // Detect and set navigation direction
      const direction = currentGroup && !targetGroup ? 'back' : 'forward';
      document.documentElement.setAttribute('data-nav-direction', direction);

      // Build query params — always `set` so the search string is non-empty
      // even when targetGroup is '' (the Next.js 16.2 workaround).
      const params = new URLSearchParams(searchParams?.toString());
      params.set('group', targetGroup);

      navigateToLibrary(router, `${params.toString()}`);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [searchParams, router],
  );

  const handleBackUpOneGroupLevel = () => {
    if (!currentGroupPath) return;
    const segments = currentGroupPath.split('/');
    const parentPath = segments.length > 1 ? segments.slice(0, -1).join('/') : undefined;
    const parentGroupId = parentPath ? getGroupId(parentPath) || '' : '';
    setIsSelectAll(false);
    setIsSelectNone(false);
    handleLibraryNavigation(parentGroupId);
  };

  const handleBackUpOneGroupLevelRef = useRef(handleBackUpOneGroupLevel);
  handleBackUpOneGroupLevelRef.current = handleBackUpOneGroupLevel;
  const triggerBackUpOneGroupLevel = useCallback(() => handleBackUpOneGroupLevelRef.current(), []);

  useKeyDownActions({
    onCancel: triggerBackUpOneGroupLevel,
    enabled: !!appService?.isAndroidApp && !!currentGroupPath,
  });

  useEffect(() => {
    const doCheckAppUpdates = async () => {
      // Gate the proactive update / release-notes prompt behind
      // ENABLE_NATIVE_DOWNLOADS so the enterprise web-only build never
      // pops the "new version" dialog. The flag is the single source of
      // truth for every native-download surface; leaving this call
      // ungated would let the dialog appear if a future build re-enables
      // hasUpdater while the flag stays off.
      if (!ENABLE_NATIVE_DOWNLOADS) return;
      if (appService?.hasUpdater && settings.autoCheckUpdates) {
        await checkForAppUpdates(_);
      } else if (appService?.hasUpdater === false) {
        checkAppReleaseNotes();
      }
    };
    if (settings.alwaysOnTop) {
      tauriHandleSetAlwaysOnTop(settings.alwaysOnTop);
    }
    doCheckAppUpdates();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [appService?.hasUpdater, settings]);

  useEffect(() => {
    if (appService?.isMobileApp) {
      lockScreenOrientation({ orientation: 'auto' });
    }
  }, [appService]);

  useEffect(() => {
    if (appService?.hasWindow) {
      const currentWebview = getCurrentWebview();
      const unlisten = currentWebview.listen('close-reader-window', async () => {
        // Reader windows are independent Tauri webviews with their own
        // libraryStore instance — progress / readingStatus / move-to-front
        // updates from the reader window do NOT propagate to this main
        // window's store. Reload from disk so the library reflects the
        // changes the reader just persisted.
        const appService = await envConfig.getAppService();
        const settings = await appService.loadSettings();
        const library = await appService.loadLibraryBooks();
        setSettings(settings);
        setLibrary(library);
      });
      return () => {
        unlisten.then((fn) => fn());
      };
    }
    return;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [appService, envConfig]);

  const handleImportBookFiles = useCallback(async (event: CustomEvent) => {
    const selectedFiles: SelectedFile[] = event.detail.files;
    const groupId: string = event.detail.groupId || '';
    if (selectedFiles.length === 0) return;
    await importBooks(selectedFiles, groupId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleImportBookDirectory = useCallback(async (event: CustomEvent) => {
    const dirPath: string | undefined = event.detail?.path;
    if (!dirPath) return;
    await handleImportBooksFromDirectory(dirPath);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    eventDispatcher.on('import-book-files', handleImportBookFiles);
    eventDispatcher.on('import-book-directory', handleImportBookDirectory);
    return () => {
      eventDispatcher.off('import-book-files', handleImportBookFiles);
      eventDispatcher.off('import-book-directory', handleImportBookDirectory);
    };
  }, [handleImportBookFiles, handleImportBookDirectory]);

  useEffect(() => {
    if (!libraryBooks.some((book) => !book.deletedAt)) {
      handleSetSelectMode(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [libraryBooks]);

  const processOpenWithFiles = useCallback(
    async (appService: AppService, openWithFiles: string[], libraryBooks: Book[]) => {
      // Readonly deployment short-circuit: in iSungrow private mode the
      // Tauri "open-with" deep-link must not auto-import books.
      if (!isImportEnabled()) {
        return false;
      }
      const settings = await appService.loadSettings();
      const bookIds: string[] = [];
      for (const file of openWithFiles) {
        console.log('Open with book:', file);
        try {
          const temp = appService.isMobile ? false : !settings.autoImportBooksOnOpen;
          const book = await appService.importBook(file, libraryBooks, { transient: temp });
          if (book) {
            bookIds.push(book.hash);
          }
          if (user && book && !temp && !book.uploadedAt && settings.autoUpload) {
            setTimeout(() => {
              console.log('Queueing upload for book:', book.title);
              transferManager.queueUpload(book);
              // wait for the initialization of the transfer manager and opening of the book
            }, 3000);
          }
        } catch (error) {
          console.log('Failed to import book:', file, error);
        }
      }
      setLibrary(libraryBooks);
      appService.saveLibraryBooks(libraryBooks);

      console.log('Opening books:', bookIds);
      if (bookIds.length > 0) {
        setPendingNavigationBookIds(bookIds);
        return true;
      }
      return false;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const handleOpenLastBooks = async (
    appService: AppService,
    lastBookIds: string[],
    libraryBooks: Book[],
  ) => {
    if (lastBookIds.length === 0) return false;
    const bookIds: string[] = [];
    for (const bookId of lastBookIds) {
      const book = libraryBooks.find((b) => b.hash === bookId);
      if (book && (await appService.isBookAvailable(book))) {
        bookIds.push(book.hash);
      }
    }
    console.log('Opening last books:', bookIds);
    if (bookIds.length > 0) {
      setPendingNavigationBookIds(bookIds);
      return true;
    }
    return false;
  };

  const handleShowOPDSDialog = () => {
    setShowCatalogManager(true);
  };

  const handleDismissOPDSDialog = () => {
    setShowCatalogManager(false);
    const params = new URLSearchParams(searchParams?.toString());
    params.delete('opds');
    navigateToLibrary(router, `${params.toString()}`);
  };

  useEffect(() => {
    if (pendingNavigationBookIds) {
      const bookIds = pendingNavigationBookIds;
      setPendingNavigationBookIds(null);
      if (bookIds.length > 0) {
        navigateToReader(router, bookIds);
      }
    }
  }, [pendingNavigationBookIds, appService, router]);

  useEffect(() => {
    if (isInitiating.current) return;
    isInitiating.current = true;

    const initLogin = async () => {
      const appService = await envConfig.getAppService();
      const settings = await appService.loadSettings();
      if (token && user) {
        if (!settings.keepLogin) {
          settings.keepLogin = true;
          setSettings(settings);
          saveSettings(envConfig, settings);
        }
      } else if (settings.keepLogin) {
        router.push('/auth');
      }
    };

    const loadingTimeout = setTimeout(() => setLoading(true), 500);
    const initLibrary = async () => {
      const appService = await envConfig.getAppService();
      const settings = await appService.loadSettings();
      setSettings(settings);

      // Reuse the library from the store when we return from the reader
      const library = libraryBooks.length > 0 ? libraryBooks : await appService.loadLibraryBooks();
      let opened = false;
      if (checkOpenWithBooks) {
        opened = await handleOpenWithBooks(appService, library);
      }
      setCheckOpenWithBooks(opened);
      if (!opened && checkLastOpenBooks && settings.openLastBooks) {
        opened = await handleOpenLastBooks(appService, settings.lastOpenBooks, library);
      }
      setCheckLastOpenBooks(opened);

      setLibrary(library);
      setLibraryLoaded(true);
      if (loadingTimeout) clearTimeout(loadingTimeout);
      setLoading(false);
    };

    const handleOpenWithBooks = async (appService: AppService, library: Book[]) => {
      // Skip parseOpenWithFiles entirely in readonly mode so the deep-link
      // file list isn't even read on disk.
      if (!isImportEnabled()) return false;
      const openWithFiles = (await parseOpenWithFiles(appService)) || [];

      if (openWithFiles.length > 0) {
        return await processOpenWithFiles(appService, openWithFiles, library);
      }
      return false;
    };

    initLogin();
    initLibrary();
    return () => {
      setCheckOpenWithBooks(false);
      setCheckLastOpenBooks(false);
      isInitiating.current = false;
    };
    // searchParams is used to tigger parsing OPEN_WITH_FILES
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  useEffect(() => {
    const group = searchParams?.get('group') || '';
    const groupName = getGroupName(group);
    setCurrentGroupPath(groupName);
  }, [libraryBooks, searchParams, getGroupName]);

  useEffect(() => {
    const group = searchParams?.get('group') || '';
    restoreScrollPosition(group);
  }, [searchParams, restoreScrollPosition]);

  // Track current series/author group for navigation header
  useEffect(() => {
    const groupId = searchParams?.get('group') || '';
    const groupByParam = searchParams?.get('groupBy');
    const groupBy = ensureLibraryGroupByType(groupByParam, settings.libraryGroupBy);

    if (
      groupId &&
      (groupBy === LibraryGroupByType.Series || groupBy === LibraryGroupByType.Author)
    ) {
      // Find the group to get its name
      const allGroups = createBookGroups(
        libraryBooks.filter((b) => !b.deletedAt),
        groupBy,
      );
      const targetGroup = findGroupById(allGroups, groupId);

      if (targetGroup) {
        setCurrentSeriesAuthorGroup({
          groupBy,
          groupName: targetGroup.displayName || targetGroup.name,
        });
      } else {
        setCurrentSeriesAuthorGroup(null);
      }
    } else {
      setCurrentSeriesAuthorGroup(null);
    }
  }, [libraryBooks, searchParams, settings.libraryGroupBy]);

  useEffect(() => {
    if (demoBooks.length > 0 && libraryLoaded) {
      const newLibrary = [...libraryBooks];
      for (const book of demoBooks) {
        const idx = newLibrary.findIndex((b) => b.hash === book.hash);
        if (idx === -1) {
          newLibrary.push(book);
        } else {
          newLibrary[idx] = book;
        }
      }
      setLibrary(newLibrary);
      appService?.saveLibraryBooks(newLibrary);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [demoBooks, libraryLoaded]);

  const importBooks = async (files: SelectedFile[], groupId?: string) => {
    setLoading(true);
    const { library } = useLibraryStore.getState();
    // Build the lookup index ONCE per import batch so each book lookup is
    // O(1) instead of O(n) over the existing library. importBook also keeps
    // the index updated as new books are appended, so subsequent files in
    // the same batch see the additions.
    const lookupIndex = buildBookLookupIndex(library);
    const failedImports: Array<{ filename: string; errorMessage: string }> = [];
    const successfulImports: string[] = [];

    const processFile = async (selectedFile: SelectedFile): Promise<Book | null> => {
      const file = selectedFile.file || selectedFile.path;
      if (!file) return null;
      try {
        const book = await appService?.importBook(file, library, { lookupIndex });
        if (!book) return null;
        const { path, basePath } = selectedFile;
        if (groupId) {
          book.groupId = groupId;
          book.groupName = getGroupName(groupId);
        } else if (path && basePath) {
          const rootPath = getDirPath(basePath);
          const groupName = getDirPath(path).replace(rootPath, '').replace(/^\//, '');
          book.groupName = groupName;
          book.groupId = getGroupId(groupName);
        }

        // task 06-15-pdf-ocr-searchable (PR2): a scanned-PDF placeholder MUST be
        // uploaded so the server OCR worker can fetch the source file — even
        // when autoUpload is off. (queueUpload is still gated by the service-
        // layer isImportEnabled() check, so readonly deployments stay safe.)
        // Non-scanned books keep the original autoUpload-gated behavior.
        const isOcrPlaceholderBook = book.ocrStatus === 'processing';
        if (user && !book.uploadedAt && (settings.autoUpload || isOcrPlaceholderBook)) {
          console.log('Queueing upload for book:', book.title);
          transferManager.queueUpload(book);
        }
        successfulImports.push(book.title);
        return book;
      } catch (error) {
        const filename = typeof file === 'string' ? file : file.name;
        const baseFilename = getFilename(filename);
        const errorMessage = error instanceof Error ? _(getImportErrorMessage(error.message)) : '';
        failedImports.push({ filename: baseFilename, errorMessage });
        console.error('Failed to import book:', filename, error);
        return null;
      }
    };

    const concurrency = 4;
    for (let i = 0; i < files.length; i += concurrency) {
      const batch = files.slice(i, i + concurrency);
      const importedBooks = (await Promise.all(batch.map(processFile))).filter((book) => !!book);
      // Update store state per batch (so the UI can render imported books
      // incrementally) but defer disk persistence until the entire batch is
      // done — saving library.json once per batch of 4 books was the dominant
      // cost for large imports.
      await updateBooks(envConfig, importedBooks, { skipSave: true });
    }

    // Persist the full library once after every file in the batch is done.
    if (successfulImports.length > 0) {
      const finalLibrary = useLibraryStore.getState().library;
      const finalAppService = await envConfig.getAppService();
      await finalAppService.saveLibraryBooks(finalLibrary);
    }

    pushLibrary();

    if (failedImports.length > 0) {
      const filenames = failedImports.map((f) => f.filename);
      const errorMessage = failedImports.find((f) => f.errorMessage)?.errorMessage || '';

      eventDispatcher.dispatch('toast', {
        message:
          _('Failed to import book(s): {{filenames}}', {
            filenames: listFormater(false).format(filenames),
          }) + (errorMessage ? `\n${errorMessage}` : ''),
        timeout: 5000,
        type: 'error',
      });
    } else if (successfulImports.length > 0) {
      eventDispatcher.dispatch('toast', {
        message: _('Successfully imported {{count}} book(s)', {
          count: successfulImports.length,
        }),
        timeout: 2000,
        type: 'success',
      });
    }

    setLoading(false);
  };

  const updateBookTransferProgress = throttle((bookHash: string, progress: ProgressPayload) => {
    if (progress.total === 0) return;
    const progressPct = (progress.progress / progress.total) * 100;
    setBooksTransferProgress((prev) => ({
      ...prev,
      [bookHash]: progressPct,
    }));
  }, 500);

  const handleBookUpload = useCallback(
    async (book: Book, _syncBooks = true) => {
      // Use transfer queue for uploads - priority 1 for manual uploads (higher priority)
      const transferId = transferManager.queueUpload(book, 1);
      if (transferId) {
        eventDispatcher.dispatch('toast', {
          type: 'info',
          timeout: 2000,
          message: _('Upload queued: {{title}}', {
            title: book.title,
          }),
        });
        return true;
      }
      return false;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const handleBookDownload = useCallback(
    async (book: Book, downloadOptions: { redownload?: boolean; queued?: boolean } = {}) => {
      const { redownload = false, queued = false } = downloadOptions;
      if (redownload || !queued) {
        try {
          await appService?.downloadBook(book, false, redownload, (progress) => {
            updateBookTransferProgress(book.hash, progress);
          });
          await updateBook(envConfig, book);
          eventDispatcher.dispatch('toast', {
            type: 'info',
            timeout: 2000,
            message: _('Book downloaded: {{title}}', {
              title: book.title,
            }),
          });
          return true;
        } catch {
          eventDispatcher.dispatch('toast', {
            message: _('Failed to download book: {{title}}', {
              title: book.title,
            }),
            type: 'error',
          });
          return false;
        }
      }

      // Use transfer queue for normal downloads - priority 1 for manual downloads
      const transferId = transferManager.queueDownload(book, 1);
      if (transferId) {
        eventDispatcher.dispatch('toast', {
          type: 'info',
          timeout: 2000,
          message: _('Download queued: {{title}}', {
            title: book.title,
          }),
        });
        return true;
      }
      return false;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [appService],
  );

  const handleBookDelete = (deleteAction: DeleteAction) => {
    return async (book: Book, syncBooks = true) => {
      const deletionMessages = {
        both: _('Book deleted: {{title}}', { title: book.title }),
        cloud: _('Deleted cloud backup of the book: {{title}}', { title: book.title }),
        local: _('Deleted local copy of the book: {{title}}', { title: book.title }),
      };
      const deletionFailMessages = {
        both: _('Failed to delete book: {{title}}', { title: book.title }),
        cloud: _('Failed to delete cloud backup of the book: {{title}}', { title: book.title }),
        local: _('Failed to delete local copy of the book: {{title}}', { title: book.title }),
      };

      try {
        // Handle local deletion immediately
        if (deleteAction === 'local' || deleteAction === 'both') {
          await appService?.deleteBook(book, 'local');
          if (deleteAction === 'both') {
            book.deletedAt = Date.now();
            book.downloadedAt = null;
            book.coverDownloadedAt = null;
          }
          await updateBook(envConfig, book);
          clearBookData(book.hash);
          if (syncBooks) pushLibrary();
        }

        // Queue cloud deletion
        if (deleteAction === 'cloud' || deleteAction === 'both') {
          const transferId = transferManager.queueDelete(book, 1, true);
          if (!transferId) {
            throw new Error('Failed to queue cloud deletion');
          }
        }

        eventDispatcher.dispatch('toast', {
          type: 'info',
          timeout: 1000,
          message: deletionMessages[deleteAction],
        });
        return true;
      } catch {
        eventDispatcher.dispatch('toast', {
          message: deletionFailMessages[deleteAction],
          type: 'error',
        });
        return false;
      }
    };
  };

  const handleUpdateMetadata = async (book: Book, metadata: BookMetadata) => {
    book.metadata = metadata;
    book.title = formatTitle(metadata.title);
    book.author = formatAuthors(metadata.author);
    book.primaryLanguage = getPrimaryLanguage(metadata.language);
    book.updatedAt = Date.now();
    if (metadata.coverImageBlobUrl || metadata.coverImageUrl || metadata.coverImageFile) {
      book.coverImageUrl = metadata.coverImageBlobUrl || metadata.coverImageUrl;
      try {
        await appService?.updateCoverImage(
          book,
          metadata.coverImageBlobUrl || metadata.coverImageUrl,
          metadata.coverImageFile,
        );
      } catch (error) {
        console.warn('Failed to update cover image:', error);
      }
    }
    if (isWebAppPlatform()) {
      // Clear HTTP cover image URL if cover is updated with a local file
      if (metadata.coverImageBlobUrl) {
        metadata.coverImageUrl = undefined;
      }
    } else {
      metadata.coverImageUrl = undefined;
    }
    metadata.coverImageBlobUrl = undefined;
    metadata.coverImageFile = undefined;
    await updateBook(envConfig, book);
  };

  const handleImportBooksFromFiles = async () => {
    setIsSelectMode(false);
    console.log('Importing books from files...');
    selectFiles({ type: 'books', multiple: true }).then((result) => {
      if (result.files.length === 0 || result.error) return;
      const groupId = searchParams?.get('group') || '';
      importBooks(result.files, groupId);
    });
  };

  const handleImportBooksFromDirectory = async (dirPath?: string) => {
    if (!appService || !isTauriAppPlatform()) return;

    setIsSelectMode(false);
    console.log('Importing books from directory...');
    let importDirectory: string | undefined = dirPath;
    if (!importDirectory) {
      if (appService.isAndroidApp) {
        if (!(await requestStoragePermission())) return;
        const response = await selectDirectory();
        importDirectory = response.path;
      } else {
        const selectedDir = await appService.selectDirectory?.('read');
        importDirectory = selectedDir;
      }
    }
    if (!importDirectory) {
      console.log('No directory selected');
      return;
    }
    const files = await appService.readDirectory(importDirectory, 'None');
    const supportedFiles = files.filter((file) => {
      const ext = file.path.split('.').pop()?.toLowerCase() || '';
      return SUPPORTED_BOOK_EXTS.includes(ext);
    });
    const toImportFiles = await Promise.all(
      supportedFiles.map(async (file) => {
        return {
          path: await joinPaths(importDirectory, file.path),
          basePath: importDirectory,
        };
      }),
    );
    importBooks(toImportFiles, undefined);
  };

  const handleSetSelectMode = (selectMode: boolean) => {
    if (selectMode && appService?.hasHaptics) {
      impactFeedback('medium');
    }
    setIsSelectMode(selectMode);
    setIsSelectAll(false);
    setIsSelectNone(false);
  };

  const handleSelectAll = () => {
    setIsSelectAll(true);
    setIsSelectNone(false);
  };

  const handleDeselectAll = () => {
    setIsSelectNone(true);
    setIsSelectAll(false);
  };

  const handleShowDetailsBook = (book: Book) => {
    setShowDetailsBook(book);
  };

  const handleNavigateToPath = (path: string | undefined) => {
    const group = path ? getGroupId(path) || '' : '';
    setIsSelectAll(false);
    setIsSelectNone(false);
    handleLibraryNavigation(group);
  };

  // Filter the bookshelf down to a single collection via the `collection` URL
  // param. Reuses the existing search-params plumbing so it composes with
  // q / sort / view; the param is read by Bookshelf's `filteredBooks`. Clears
  // the personal-booklist `tag` filter so the two stay mutually exclusive.
  const handleSelectCollection = useCallback(
    (collectionName: string) => {
      const params = new URLSearchParams(searchParams?.toString());
      params.delete('tag');
      if (collectionName) {
        params.set('collection', collectionName);
      } else {
        params.delete('collection');
      }
      navigateToLibrary(router, params.toString());
    },
    [router, searchParams],
  );

  // Filter the bookshelf down to a single personal booklist via the `tag` URL
  // param (mirrors handleSelectCollection). Clears `collection` so collection
  // and personal-booklist filters never stack.
  const handleSelectTag = useCallback(
    (tagName: string) => {
      const params = new URLSearchParams(searchParams?.toString());
      params.delete('collection');
      if (tagName) {
        params.set('tag', tagName);
      } else {
        params.delete('tag');
      }
      navigateToLibrary(router, params.toString());
    },
    [router, searchParams],
  );

  // Clear the reading-status (`status`) view filter. Set from ViewMenu; this
  // only handles the pill's clear (✕) action, mirroring the collection/tag
  // pills. The status filter is independent and may coexist with them.
  const handleClearStatus = useCallback(() => {
    const params = new URLSearchParams(searchParams?.toString());
    params.delete('status');
    navigateToLibrary(router, params.toString());
  }, [router, searchParams]);

  // Switch into the dedicated shelf view (weread-style "我的书架") via the
  // `shelf=1` URL param. Reuses the existing search-params / router plumbing so
  // it composes with sort/view. Drops the browse-time filters (collection / tag /
  // status / group / search) so the shelf opens to a clean "just my shelf" list.
  const handleOpenShelf = useCallback(() => {
    const params = new URLSearchParams(searchParams?.toString());
    params.set('shelf', '1');
    params.delete('collection');
    params.delete('tag');
    params.delete('status');
    params.delete('group');
    params.delete('q');
    navigateToLibrary(router, params.toString());
  }, [router, searchParams]);

  // Return from the shelf view back to the default library/bookstore view by
  // dropping the `shelf` param.
  const handleCloseShelf = useCallback(() => {
    const params = new URLSearchParams(searchParams?.toString());
    params.delete('shelf');
    navigateToLibrary(router, params.toString());
  }, [router, searchParams]);

  // Open a book from a discovery rail. Mirrors BookshelfItem's open path: pull
  // the file down first when it's a metadata-only card (uploaded, not yet
  // downloaded), then route to the reader (or a dedicated window).
  const handleOpenBook = useCallback(
    async (book: Book) => {
      if (book.uploadedAt && !book.downloadedAt) {
        if (await appService?.isBookAvailable(book)) {
          if (!book.downloadedAt || !book.coverDownloadedAt) {
            book.downloadedAt = Date.now();
            book.coverDownloadedAt = Date.now();
            await updateBook(envConfig, book);
          }
        } else {
          const loadingTimeout = setTimeout(() => setLoading(true), 200);
          let available = false;
          try {
            available = await handleBookDownload(book, { queued: false });
            await updateBook(envConfig, book);
          } finally {
            clearTimeout(loadingTimeout);
            setLoading(false);
          }
          if (!available) return;
        }
      }
      if (appService?.hasWindow && settings.openBookInNewWindow) {
        showReaderWindow(appService, [book.hash]);
      } else {
        navigateToReader(router, [book.hash]);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [appService, envConfig, handleBookDownload, router, settings.openBookInNewWindow],
  );

  if (!appService || !insets || checkOpenWithBooks || checkLastOpenBooks) {
    return <div className={clsx('full-height', !appService?.isLinuxApp && 'bg-base-200')} />;
  }

  const hasActiveBooks = libraryBooks.some((book) => !book.deletedAt);
  const showBookshelf = libraryLoaded || libraryBooks.length > 0;
  // First load (or a first sync that hasn't produced any books yet) shows a
  // content-shaped skeleton instead of an empty screen / bare spinner. Once the
  // library has loaded — even to an empty state — we hand off to the real views.
  const showSkeleton = !libraryLoaded && !hasActiveBooks && (loading || isSyncing);

  // The discovery rails show in the *default* browsing state. The default
  // groupBy is `Group` (see services/constants.ts), and both a flat (none) and a
  // top-level folder (group) shelf read as "default browsing", so discovery
  // shows in both. We hand the screen over only when the user searches (`q`),
  // drills into a specific group/series/author (`group`), filters by a
  // collection (`collection`), or *explicitly* picks a series/author grouping —
  // those views own the screen and the rails would compete. An empty
  // `groupParam` with the settings default of `Group` still counts as default
  // browsing, so discovery appears there too.
  const queryParam = searchParams?.get('q') || '';
  const groupParam = searchParams?.get('group') || '';
  const collectionParam = searchParams?.get('collection') || '';
  const tagParam = searchParams?.get('tag') || '';
  const statusParam = ensureReadingStatusFilter(searchParams?.get('status'));
  // Dedicated shelf view (weread-style "我的书架"): a separate URL param from
  // `view` (grid/list mode). When on, the bookshelf shows only books the user
  // added to their shelf and the discovery rails are hidden.
  const shelfView = searchParams?.get('shelf') === '1';
  const activeGroupBy = ensureLibraryGroupByType(
    searchParams?.get('groupBy'),
    settings.libraryGroupBy,
  );
  const showDiscovery =
    shouldShowDiscovery({
      queryTerm: queryParam,
      group: groupParam,
      collection: collectionParam,
      tag: tagParam,
      status: statusParam ?? '',
      shelf: shelfView,
      groupBy: activeGroupBy,
    }) && libraryBooks.some((book) => !book.deletedAt);

  // Whether the user has any books on their shelf (phase ① `addedToShelfAt`).
  // Drives the shelf view's empty-state vs. grid.
  const hasShelfBooks = libraryBooks.some((book) => !book.deletedAt && bookOnShelf(book));

  // Discovery rails are rendered inside the Bookshelf's Virtuoso scroller (as its
  // `Header`) so the hero + recommendations + book grid live in one scroller and
  // scroll together (weread-style). Rendering them as a sibling above a `height:0`
  // Bookshelf previously killed the only scroller, breaking wheel scroll. The
  // outer max-width keeps the header in the same scroller as the book grid;
  // DiscoveryHeader carries the narrower weread-style content column and its own
  // px-* gutters. LibraryHero is the weread-style centered search entry; the
  // titlebar's own (duplicate) search box is hidden so the page has just one
  // prominent search. Hidden in select mode and whenever discovery is gated off.
  const discoveryNode =
    showDiscovery && !isSelectMode ? (
      <div className='w-full'>
        {/* Search zone as its own surface layer (weread-style): a full-width
            band with a subtle tint + bottom divider so the search header reads
            apart from the content below — the white search box pops against the
            tint. e-ink drops the tint and keeps a crisp 1px divider. LibraryHero
            centers its own max-w column inside the band. */}
        <div className='border-base-300/60 eink:border-base-content not-eink:bg-base-300/40 not-eink:shadow-[0_6px_16px_-12px_rgba(0,0,0,0.25)] w-full border-b'>
          <LibraryHero libraryBooks={libraryBooks} />
        </div>
        <DiscoveryHeader
          libraryBooks={libraryBooks}
          onOpenBook={handleOpenBook}
          onShowDetails={handleShowDetailsBook}
          onSelectCollection={handleSelectCollection}
          onSelectTag={handleSelectTag}
          followedNames={followedNames}
          onToggleFollow={handleToggleFollow}
          onOpenShelf={handleOpenShelf}
        />
      </div>
    ) : null;

  return (
    <div
      ref={pageRef}
      aria-label={_('Your Library')}
      className={clsx(
        'library-page text-base-content full-height flex select-none flex-col overflow-hidden',
        viewSettings?.isEink ? 'bg-base-100' : 'bg-base-200',
        appService?.hasRoundedWindow && isRoundedWindow && 'window-border rounded-window',
      )}
    >
      <div
        className='relative top-0 z-40 w-full'
        role='banner'
        tabIndex={-1}
        aria-label={_('Library Header')}
      >
        <LibraryHeader
          isSelectMode={isSelectMode}
          isSelectAll={isSelectAll}
          onPullLibrary={pullLibrary}
          onImportBooksFromFiles={handleImportBooksFromFiles}
          onImportBooksFromDirectory={
            appService?.canReadExternalDir ? handleImportBooksFromDirectory : undefined
          }
          onOpenCatalogManager={handleShowOPDSDialog}
          onToggleSelectMode={() => handleSetSelectMode(!isSelectMode)}
          onSelectAll={handleSelectAll}
          onDeselectAll={handleDeselectAll}
        />
        <progress
          aria-label={_('Library Sync Progress')}
          aria-hidden={isSyncing ? 'false' : 'true'}
          className={clsx(
            'progress progress-success absolute inset-x-0 bottom-0 h-1 translate-y-[2px] transition-opacity duration-200 sm:translate-y-[4px]',
            isSyncing ? 'opacity-100' : 'opacity-0',
          )}
          value={syncProgress * 100}
          max='100'
        />
      </div>
      {(loading || isSyncing) && !showSkeleton && (
        <div className='fixed inset-0 z-50 flex items-center justify-center'>
          <Spinner loading />
        </div>
      )}
      {currentGroupPath && (
        <div
          className={`transition-all duration-300 ease-in-out ${
            currentGroupPath ? 'opacity-100' : 'max-h-0 opacity-0'
          }`}
        >
          <div className='flex flex-wrap items-center gap-y-1 px-4 text-base'>
            <button
              onClick={() => handleNavigateToPath(undefined)}
              className='hover:bg-base-300 text-base-content/85 rounded px-2 py-1'
            >
              {_('All')}
            </button>
            {getBreadcrumbs(currentGroupPath).map((crumb, index, array) => {
              const isLast = index === array.length - 1;
              return (
                <React.Fragment key={index}>
                  <MdChevronRight size={iconSize} className='text-neutral-content' />
                  {isLast ? (
                    <span className='truncate rounded px-2 py-1'>{crumb.name}</span>
                  ) : (
                    <button
                      onClick={() => handleNavigateToPath(crumb.path)}
                      className='hover:bg-base-300 text-base-content/85 truncate rounded px-2 py-1'
                    >
                      {crumb.name}
                    </button>
                  )}
                </React.Fragment>
              );
            })}
          </div>
        </div>
      )}
      {currentSeriesAuthorGroup && (
        <GroupHeader
          groupBy={currentSeriesAuthorGroup.groupBy}
          groupName={currentSeriesAuthorGroup.groupName}
        />
      )}
      {collectionParam && (
        <div className='flex flex-wrap items-center gap-2 px-4 py-2 sm:px-6'>
          <span className='text-base-content/70 text-sm'>{_('Collection')}</span>
          <button
            type='button'
            onClick={() => handleSelectCollection('')}
            className={clsx(
              'eink-bordered group flex items-center gap-2',
              'border-base-200 bg-base-100 rounded-full border py-1 pe-2 ps-3',
              'text-base-content text-sm font-medium',
              'hover:bg-base-200/60 transition-colors duration-150',
              'focus-visible:ring-base-content/15 focus-visible:outline-none focus-visible:ring-2',
            )}
            aria-label={_('Clear collection filter')}
          >
            <span className='line-clamp-1'>{collectionParam}</span>
            <IoMdCloseCircle className='text-base-content/50 h-4 w-4' />
          </button>
        </div>
      )}
      {tagParam && (
        <div className='flex flex-wrap items-center gap-2 px-4 py-2 sm:px-6'>
          <span className='text-base-content/70 text-sm'>{_('My Booklist')}</span>
          <button
            type='button'
            onClick={() => handleSelectTag('')}
            className={clsx(
              'eink-bordered group flex items-center gap-2',
              'border-base-200 bg-base-100 rounded-full border py-1 pe-2 ps-3',
              'text-base-content text-sm font-medium',
              'hover:bg-base-200/60 transition-colors duration-150',
              'focus-visible:ring-base-content/15 focus-visible:outline-none focus-visible:ring-2',
            )}
            aria-label={_('Clear booklist filter')}
          >
            <span className='line-clamp-1'>{tagParam}</span>
            <IoMdCloseCircle className='text-base-content/50 h-4 w-4' />
          </button>
        </div>
      )}
      {statusParam && (
        <div className='flex flex-wrap items-center gap-2 px-4 py-2 sm:px-6'>
          <span className='text-base-content/70 text-sm'>{_('Reading Status')}</span>
          <button
            type='button'
            onClick={handleClearStatus}
            className={clsx(
              'eink-bordered group flex items-center gap-2',
              'border-base-200 bg-base-100 rounded-full border py-1 pe-2 ps-3',
              'text-base-content text-sm font-medium',
              'hover:bg-base-200/60 transition-colors duration-150',
              'focus-visible:ring-base-content/15 focus-visible:outline-none focus-visible:ring-2',
            )}
            aria-label={_('Clear reading status filter')}
          >
            <span className='line-clamp-1'>
              {statusParam === 'unread'
                ? _('Unread')
                : statusParam === 'reading'
                  ? _('Reading')
                  : _('Finished')}
            </span>
            <IoMdCloseCircle className='text-base-content/50 h-4 w-4' />
          </button>
        </div>
      )}
      {/* Shelf-view header (weread-style "我的书架"): title + "返回书库" link, plus
          the two shelf-only affordances the user asked to group here — the shelf
          search box and the sync entry (moved out of the global titlebar). Driven
          by the same `q` param so search composes with the shelf filter from
          phase ②. Rendered above the shelf grid whenever the shelf view is active
          and the library is not in its first-load skeleton state. */}
      {shelfView && !showSkeleton && (
        <ShelfHeader onClose={handleCloseShelf} onPullLibrary={pullLibrary} />
      )}
      {showSkeleton && (
        <div className='flex min-h-0 flex-grow flex-col overflow-hidden'>
          <LibrarySkeleton />
        </div>
      )}
      {!showSkeleton &&
        showBookshelf &&
        (shelfView && !hasShelfBooks ? (
          // Shelf view with nothing added yet: a focused empty state guiding the
          // user back to the bookstore to read + add books to their shelf.
          <div className='hero drop-zone h-screen items-center justify-center'>
            <div className='hero-content text-neutral-content text-center'>
              <div className='flex max-w-md flex-col items-center'>
                <PiBooks aria-hidden className='text-base-content/60 mb-10 size-16' />
                <h1 className='mb-5 text-balance text-3xl font-semibold leading-tight tracking-tight'>
                  {_('Your shelf is empty')}
                </h1>
                <p className='text-base-content/70 mb-12 text-pretty text-base leading-relaxed'>
                  {_(
                    'No books on your shelf yet. Read a book from the library and add it to your shelf.',
                  )}
                </p>
                <button
                  type='button'
                  className='btn btn-primary h-11 min-h-11 rounded-lg'
                  onClick={handleCloseShelf}
                >
                  {_('Back to Library')}
                </button>
              </div>
            </div>
          </div>
        ) : hasActiveBooks ? (
          <div aria-label={_('Your Bookshelf')} className='flex min-h-0 flex-grow flex-col'>
            <div
              ref={containerRef}
              className={clsx(
                'scroll-container drop-zone flex min-h-0 flex-grow flex-col',
                isDragging && 'drag-over',
              )}
              style={{
                paddingInlineEnd: `${insets.right}px`,
                paddingInlineStart: `${insets.left}px`,
              }}
            >
              <DropIndicator />
              {/* The Bookshelf fills the remaining height (`flex-grow min-h-0`) so
                  its internal Virtuoso/OverlayScrollbars scroller gets a real,
                  non-zero height. The discovery rails ride inside that scroller as
                  the Virtuoso `Header` (passed via `discoveryHeader`) so hero +
                  recommendations + grid scroll together as one weread-style page.
                  In the shelf view the discovery rails are gated off (showDiscovery
                  is false), so `discoveryHeader` is null and only the shelf grid
                  shows. */}
              <Bookshelf
                libraryBooks={libraryBooks}
                isSelectMode={isSelectMode}
                isSelectAll={isSelectAll}
                isSelectNone={isSelectNone}
                onScrollerRef={handleScrollerRef}
                handleImportBooks={handleImportBooksFromFiles}
                handleBookUpload={handleBookUpload}
                handleBookDownload={handleBookDownload}
                handleBookDelete={handleBookDelete('both')}
                handleSetSelectMode={handleSetSelectMode}
                handleShowDetailsBook={handleShowDetailsBook}
                handleLibraryNavigation={handleLibraryNavigation}
                booksTransferProgress={booksTransferProgress}
                handlePushLibrary={pushLibrary}
                discoveryHeader={discoveryNode}
                // Gate the grid's discovery-exclusion on the SAME condition that
                // renders `discoveryNode` (`showDiscovery && !isSelectMode`). In
                // select mode the DiscoveryHeader unmounts and stops reporting
                // `renderedHashes`, so a stale non-empty set would otherwise make
                // the grid keep hiding books that no longer appear in any rail —
                // leaving them unselectable. Passing the empty set restores the
                // full grid for selection.
                discoveryHashes={
                  showDiscovery && !isSelectMode ? discoveryHashes : EMPTY_DISCOVERY_HASHES
                }
              />
            </div>
          </div>
        ) : (
          <div className='hero drop-zone h-screen items-center justify-center'>
            <DropIndicator />
            <LibraryEmptyState onImport={handleImportBooksFromFiles} />
          </div>
        ))}
      {showDetailsBook && (
        <BookDetailModal
          isOpen={!!showDetailsBook}
          book={showDetailsBook}
          onClose={() => setShowDetailsBook(null)}
          handleBookUpload={handleBookUpload}
          handleBookDownload={handleBookDownload}
          handleBookDelete={handleBookDelete('both')}
          handleBookDeleteCloudBackup={handleBookDelete('cloud')}
          handleBookDeleteLocalCopy={handleBookDelete('local')}
          handleBookMetadataUpdate={handleUpdateMetadata}
        />
      )}
      {isTransferQueueOpen && (
        <ModalPortal>
          <TransferQueuePanel />
        </ModalPortal>
      )}
      <AboutWindow />
      <KeyboardShortcutsHelp />
      <UpdaterWindow />
      <MigrateDataWindow />
      <BackupWindow onPullLibrary={pullLibrary} />
      {isSettingsDialogOpen && <SettingsDialog bookKey={''} />}
      {showCatalogManager && <CatalogDialog onClose={handleDismissOPDSDialog} />}
      <Toast />
    </div>
  );
};

const LibraryPage = () => {
  return (
    <Suspense fallback={<div className='full-height' />}>
      <LibraryPageWithSearchParams />
    </Suspense>
  );
};

export default LibraryPage;
