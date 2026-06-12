import { Book, BooksGroup, ReadingStatus } from '@/types/book';
import { LibraryGroupByType, LibrarySortByType } from '@/types/settings';
import { formatAuthors, formatTitle } from '@/utils/book';
import { md5Fingerprint } from '@/utils/md5';

/** Valid sort types for the library */
const VALID_SORT_TYPES: LibrarySortByType[] = Object.values(LibrarySortByType);

/** Valid group by types for the library */
const VALID_GROUP_BY_TYPES: LibraryGroupByType[] = Object.values(LibraryGroupByType);

/**
 * Safely cast a query parameter to LibrarySortByType with fallback.
 * Returns the value if valid, otherwise returns the fallback.
 */
export const ensureLibrarySortByType = (
  value: string | null | undefined,
  fallback: LibrarySortByType,
): LibrarySortByType => {
  if (value && VALID_SORT_TYPES.includes(value as LibrarySortByType)) {
    return value as LibrarySortByType;
  }
  return fallback;
};

/**
 * Safely cast a query parameter to LibraryGroupByType with fallback.
 * Returns the value if valid, otherwise returns the fallback.
 */
export const ensureLibraryGroupByType = (
  value: string | null | undefined,
  fallback: LibraryGroupByType,
): LibraryGroupByType => {
  if (value && VALID_GROUP_BY_TYPES.includes(value as LibraryGroupByType)) {
    return value as LibraryGroupByType;
  }
  return fallback;
};

/**
 * Find a group by ID from a list of bookshelf items.
 * Works for both manual groups and series/author groups.
 */
export const findGroupById = (
  items: (Book | BooksGroup)[],
  groupId: string,
): BooksGroup | undefined => {
  return items.find((item): item is BooksGroup => 'books' in item && item.id === groupId);
};

/**
 * Get the display name for a group, useful for breadcrumbs.
 */
export const getGroupDisplayName = (
  items: (Book | BooksGroup)[],
  groupId: string,
): string | undefined => {
  const group = findGroupById(items, groupId);
  return group?.displayName || group?.name;
};

export const createBookFilter = (queryTerm: string | null) => (item: Book) => {
  if (!queryTerm) return true;
  if (item.deletedAt) return false;
  const collectionNames = (item.collections ?? []).map((collection) => collection.name);
  let searchTerm: RegExp;
  try {
    searchTerm = new RegExp(queryTerm, 'i');
  } catch {
    const lowerQuery = queryTerm.toLowerCase();
    const title = formatTitle(item.title).toLowerCase();
    const authors = formatAuthors(item.author).toLowerCase();

    return (
      title.includes(lowerQuery) ||
      authors.includes(lowerQuery) ||
      item.format.toLowerCase().includes(lowerQuery) ||
      (item.groupName && item.groupName.toLowerCase().includes(lowerQuery)) ||
      (item.metadata?.description &&
        item.metadata.description.toLowerCase().includes(lowerQuery)) ||
      collectionNames.some((name) => name.toLowerCase().includes(lowerQuery))
    );
  }
  const title = formatTitle(item.title);
  const authors = formatAuthors(item.author);
  return (
    searchTerm.test(title) ||
    searchTerm.test(authors) ||
    searchTerm.test(item.format) ||
    (item.groupName && searchTerm.test(item.groupName)) ||
    (item.metadata?.description && searchTerm.test(item.metadata?.description)) ||
    collectionNames.some((name) => searchTerm.test(name))
  );
};

/** A collection summary derived from the `collections` membership on each book. */
export interface CollectionSummary {
  /** Collection display name (the join key — collections are matched by name). */
  name: string;
  /** Whether any membership marks this collection as admin-featured. */
  isFeatured: boolean;
  /** Number of (non-deleted) books that belong to this collection. */
  count: number;
}

/**
 * True when a book belongs to a collection with the given name.
 * Collections are matched by name (the platform sync key for B4b).
 */
export const bookInCollection = (book: Book, collectionName: string): boolean => {
  return (book.collections ?? []).some((collection) => collection.name === collectionName);
};

/**
 * Filter books down to a single collection (by name). Deleted books are dropped.
 */
export const filterBooksByCollection = (books: Book[], collectionName: string): Book[] => {
  return books.filter((book) => !book.deletedAt && bookInCollection(book, collectionName));
};

/**
 * Derive the full list of collections from a library's books.
 * Collections live as per-book `collections` memberships (synced from the
 * platform); this aggregates them into a de-duplicated, name-keyed summary with
 * book counts and an `isFeatured` flag (true if any membership marks it
 * featured). Sorted featured-first, then by descending count, then by name.
 */
export const deriveCollections = (books: Book[]): CollectionSummary[] => {
  const summaries = new Map<string, CollectionSummary>();
  for (const book of books) {
    if (book.deletedAt) continue;
    for (const membership of book.collections ?? []) {
      const name = membership.name;
      if (!name) continue;
      const existing = summaries.get(name);
      if (existing) {
        existing.count += 1;
        existing.isFeatured = existing.isFeatured || membership.isFeatured;
      } else {
        summaries.set(name, { name, isFeatured: membership.isFeatured, count: 1 });
      }
    }
  }
  return Array.from(summaries.values()).sort((a, b) => {
    if (a.isFeatured !== b.isFeatured) return a.isFeatured ? -1 : 1;
    if (a.count !== b.count) return b.count - a.count;
    return a.name.localeCompare(b.name);
  });
};

/** A personal-booklist summary derived from the `tags` membership on each book. */
export interface TagSummary {
  /** Tag name (the join key — personal booklists are matched by tag string). */
  name: string;
  /** Number of (non-deleted) books that carry this tag. */
  count: number;
}

/**
 * True when a book carries the given personal-booklist tag.
 * Personal booklists are an M:N membership stored on `book.tags` (mirrors the
 * admin `collections` membership, but user-owned and editable from the shelf).
 */
export const bookHasTag = (book: Book, tag: string): boolean => {
  return (book.tags ?? []).includes(tag);
};

/**
 * Filter books down to a single personal booklist (by tag). Deleted books are
 * dropped. Mirrors `filterBooksByCollection`.
 */
export const filterBooksByTag = (books: Book[], tag: string): Book[] => {
  return books.filter((book) => !book.deletedAt && bookHasTag(book, tag));
};

/**
 * Derive the user's personal booklists from a library's books. Personal
 * booklists live as per-book `tags` memberships (M:N, synced with the book via
 * the normal book sync path); this aggregates them into a de-duplicated,
 * name-keyed summary with book counts, sorted alphabetically by name. Deleted
 * books and empty tag strings are ignored. Mirrors `deriveCollections`.
 */
export const deriveTags = (books: Book[]): TagSummary[] => {
  const summaries = new Map<string, TagSummary>();
  for (const book of books) {
    if (book.deletedAt) continue;
    for (const tag of book.tags ?? []) {
      const name = tag?.trim();
      if (!name) continue;
      const existing = summaries.get(name);
      if (existing) {
        existing.count += 1;
      } else {
        summaries.set(name, { name, count: 1 });
      }
    }
  }
  return Array.from(summaries.values()).sort((a, b) => a.name.localeCompare(b.name));
};

/**
 * True when a book is "on the shelf" — i.e. the user actively added it (phase
 * ①). We key off the *presence* of the `addedToShelfAt` stamp, not its value, so
 * even an early-epoch timestamp counts; an unset stamp means the book lives only
 * in the wider library/bookstore.
 */
export const bookOnShelf = (book: Book): boolean => {
  return book.addedToShelfAt !== undefined && book.addedToShelfAt !== null;
};

/**
 * Narrow a library down to the books on the user's shelf (the `?shelf=1` view).
 * Deleted books are dropped, mirroring `filterBooksByCollection` /
 * `filterBooksByTag`.
 */
export const filterBooksOnShelf = (books: Book[]): Book[] => {
  return books.filter((book) => !book.deletedAt && bookOnShelf(book));
};

/** Compute a reading-progress percentage (0–100) or null when unknown. */
export const getProgressPercentage = (book: Book): number | null => {
  if (!book.progress || !book.progress[1]) return null;
  if (book.progress[1] === 1) return 100;
  const percentage = Math.round((book.progress[0] / book.progress[1]) * 100);
  return Math.max(0, Math.min(100, percentage));
};

/** Reading-status filter values used by the bookshelf `status` URL param. */
export type ReadingStatusFilter = ReadingStatus; // 'unread' | 'reading' | 'finished'

/** The valid `status` URL-param values (one per reading-status bucket). */
const VALID_READING_STATUS_FILTERS: ReadingStatusFilter[] = ['unread', 'reading', 'finished'];

/**
 * Narrow an arbitrary `status` URL-param value to a `ReadingStatusFilter`, or
 * `null` when absent / unrecognized (e.g. "all", a stale value). `null` means
 * "no status filter — show everything".
 */
export const ensureReadingStatusFilter = (
  value: string | null | undefined,
): ReadingStatusFilter | null => {
  if (value && VALID_READING_STATUS_FILTERS.includes(value as ReadingStatusFilter)) {
    return value as ReadingStatusFilter;
  }
  return null;
};

/**
 * Whether a book matches a reading-status filter (`unread` | `reading` |
 * `finished`). The explicit `book.readingStatus` always wins; when it is unset
 * the status is *inferred* from reading progress so the shelf can be filtered
 * even before the user has manually tagged anything:
 *
 * - **finished** — only an explicit `readingStatus === 'finished'`.
 * - **unread** — explicit `readingStatus === 'unread'`, OR no status and no
 *   meaningful progress (no progress, or 0%).
 * - **reading** — explicit `readingStatus === 'reading'`, OR no `finished`
 *   status and a partial progress (>0% and <100%).
 *
 * Pure + total: a book matches exactly one of the three inferred buckets when it
 * has no explicit status, so the three filters partition the shelf.
 */
export const bookMatchesStatus = (book: Book, status: ReadingStatusFilter): boolean => {
  const explicit = book.readingStatus;

  if (status === 'finished') {
    return explicit === 'finished';
  }

  const pct = getProgressPercentage(book);
  // A book counts as "started" when it has a partial progress (>0% and <100%).
  const hasPartialProgress = pct !== null && pct > 0 && pct < 100;

  if (status === 'reading') {
    if (explicit === 'reading') return true;
    if (explicit === 'finished' || explicit === 'unread') return false;
    return hasPartialProgress;
  }

  // status === 'unread'
  if (explicit === 'unread') return true;
  if (explicit) return false; // 'reading' or 'finished' are not unread
  return !hasPartialProgress;
};

/**
 * Books the user is actively reading: explicit `reading` status, or a partial
 * progress (>0% and <100%) without a `finished`/`unread` status. Sorted by most
 * recently updated first and capped at `limit`.
 */
export const getContinueReadingBooks = (books: Book[], limit = 12): Book[] => {
  const candidates = books.filter((book) => {
    if (book.deletedAt) return false;
    if (book.readingStatus === 'finished' || book.readingStatus === 'unread') return false;
    if (book.readingStatus === 'reading') return true;
    const pct = getProgressPercentage(book);
    return pct !== null && pct > 0 && pct < 100;
  });
  candidates.sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
  return candidates.slice(0, limit);
};

/** Admin-featured books, sorted most-recently-updated first, capped at `limit`. */
export const getFeaturedBooks = (books: Book[], limit = 24): Book[] => {
  const featured = books.filter(
    (book) =>
      !book.deletedAt && (book.collections ?? []).some((collection) => collection.isFeatured),
  );
  featured.sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
  return featured.slice(0, limit);
};

/**
 * Most recently uploaded books (by `uploadedAt`, descending). Books without an
 * `uploadedAt` are excluded since "latest upload" is meaningless for them.
 */
export const getLatestUploadedBooks = (books: Book[], limit = 12): Book[] => {
  const uploaded = books.filter((book) => !book.deletedAt && !!book.uploadedAt);
  uploaded.sort((a, b) => (b.uploadedAt ?? 0) - (a.uploadedAt ?? 0));
  return uploaded.slice(0, limit);
};

/** Minimum books a featured collection needs before it gets its own cover rail. */
export const FEATURED_RAIL_MIN_BOOKS = 3;

/**
 * The fully-derived, de-duplicated discovery rails rendered above the bookshelf.
 *
 * This is the single source of truth shared by `DiscoveryHeader` (which renders
 * it) and `library/page.tsx` (which reads `renderedHashes` to tell the grid which
 * books are already shown above, so the grid can exclude them). Computing both
 * the rendered rails and the exact rendered-hash set in one place guarantees the
 * grid excludes *exactly* what the header shows — no more, no less.
 */
export interface DiscoveryRails {
  /** In-progress books (deduped, after priority assignment). */
  continueReading: Book[];
  /**
   * Featured cover rails — one entry per featured collection name (empty string
   * = the unnamed "Featured" bucket). Only collections with at least
   * `FEATURED_RAIL_MIN_BOOKS` books survive; smaller ones stay reachable via the
   * "Browse by Collection" chip instead of a near-empty rail. Each book appears
   * in at most one group.
   */
  featuredGroups: [string, Book[]][];
  /** Recently-added (latest upload) cover rail (deduped). */
  latestUploaded: Book[];
  /**
   * Every `book.hash` actually rendered across all rails above. The grid filters
   * these out in the default browse view so a catalog book shows in exactly one
   * place (a rail OR the grid, never both).
   */
  renderedHashes: Set<string>;
}

/**
 * Derive the discovery rails from the catalog books with cross-rail de-dup.
 *
 * A single global `seen` set (keyed by `book.hash`) walks the rails in priority
 * order — Continue Reading > Recommended (Featured) > Recently Added — so a book
 * that qualifies for several rails renders only in the highest-priority one. This
 * matches the on-screen order: Continue Reading sits first, then the Recommended
 * block (featured groups, then Recently Added). Within Recommended, a book that
 * belongs to multiple featured collections lands in only its first group, and a
 * book already shown as Featured won't re-appear under Recently Added.
 *
 * `renderedHashes` reflects what actually renders: featured collections that fall
 * short of `FEATURED_RAIL_MIN_BOOKS` are dropped from the rails AND excluded from
 * `renderedHashes`, so those books still surface in the grid instead of vanishing.
 *
 * Pure: callers pass already-catalog-filtered books (non-deleted, non-imported);
 * this function does not re-filter by those dimensions, it only orders + de-dups.
 */
export const deriveDiscoveryRails = (catalogBooks: Book[]): DiscoveryRails => {
  const seen = new Set<string>();
  const renderedHashes = new Set<string>();

  // 1) Continue Reading (highest priority).
  const continueReading: Book[] = [];
  for (const book of getContinueReadingBooks(catalogBooks)) {
    if (seen.has(book.hash)) continue;
    seen.add(book.hash);
    continueReading.push(book);
    renderedHashes.add(book.hash);
  }

  // 2) Recommended → Featured groups. Build name-keyed buckets first (a book in
  //    several featured collections only enters its FIRST not-yet-seen bucket),
  //    then keep only buckets that reach the min size. Books in a surviving
  //    bucket are marked rendered; books only in dropped (too-small) buckets stay
  //    unseen so they can appear in the grid.
  const groups = new Map<string, Book[]>();
  for (const book of getFeaturedBooks(catalogBooks)) {
    if (seen.has(book.hash)) continue;
    const featuredNames = (book.collections ?? [])
      .filter((collection) => collection.isFeatured)
      .map((collection) => collection.name)
      .filter(Boolean);
    const key = featuredNames.length > 0 ? featuredNames[0]! : '';
    // Reserve the book so it can't also land in a later featured group, but
    // don't mark it rendered yet — its bucket might be dropped below.
    seen.add(book.hash);
    const existing = groups.get(key);
    if (existing) {
      existing.push(book);
    } else {
      groups.set(key, [book]);
    }
  }
  const featuredGroups: [string, Book[]][] = [];
  for (const [name, books] of groups) {
    if (books.length < FEATURED_RAIL_MIN_BOOKS) {
      // Too small to spotlight: release the books back to the grid.
      for (const book of books) seen.delete(book.hash);
      continue;
    }
    featuredGroups.push([name, books]);
    for (const book of books) renderedHashes.add(book.hash);
  }

  // 3) Recently Added — a FIXED shop window (产品要求 2026-06): 「最新上架」永远
  //    展示所有已上架书籍,是稳定橱窗,**不参与跨区去重、不限量、也不受当前用户的
  //    阅读进度影响**。因此它列出全部 uploaded catalog books,不 skip `seen`。一本
  //    已在「继续阅读」/「精选」出现的书会有意地在这里再出现一次。仍加入
  //    `renderedHashes`,让下方 grid 不重复渲染同一批 catalog 书。
  //    隔离性:catalogBooks 来自当前用户自己的库(per-user),所以此橱窗对每个用户
  //    都等于"全部上架书",不会因某个用户的阅读而改变别人看到的内容。
  const latestUploaded = getLatestUploadedBooks(catalogBooks, Number.MAX_SAFE_INTEGER);
  for (const book of latestUploaded) renderedHashes.add(book.hash);

  return { continueReading, featuredGroups, latestUploaded, renderedHashes };
};

/** Inputs that decide whether the discovery rails show above the shelf. */
export interface DiscoveryVisibilityState {
  /** Active search query (`q` URL param). */
  queryTerm: string;
  /** Active group drill-down (`group` URL param). */
  group: string;
  /** Active collection filter (`collection` URL param). */
  collection: string;
  /** Active personal-booklist filter (`tag` URL param). */
  tag: string;
  /** Active reading-status filter (`status` URL param). */
  status: string;
  /** Whether the dedicated "shelf" view is active (`shelf` URL param). */
  shelf: boolean;
  /** Effective groupBy (URL param resolved against the settings default). */
  groupBy: LibraryGroupByType;
}

/**
 * Whether the discovery rails should render above the bookshelf.
 *
 * Discovery shows in the *default* browsing state. The default groupBy is
 * `Group` (services/constants.ts), and both a flat (`None`) and a top-level
 * folder (`Group`) shelf read as "default browsing" — so discovery shows in
 * both. We hide the rails only when the user searches (`queryTerm`), drills into
 * a specific group/series/author (`group`), filters by a collection
 * (`collection`) or a personal booklist (`tag`), or explicitly picks a
 * series/author grouping. An empty `group` with the settings default of `Group`
 * still counts as default browsing. A reading-status filter (`status`) hides the
 * rails the same way collection/tag do. The dedicated shelf view (`shelf`) also
 * hides discovery: the shelf is the user's own curated list, with no
 * recommendation / booklist rails (weread-style "我的书架").
 */
export const shouldShowDiscovery = ({
  queryTerm,
  group,
  collection,
  tag,
  status,
  shelf,
  groupBy,
}: DiscoveryVisibilityState): boolean => {
  if (queryTerm || group || collection || tag || status || shelf) return false;
  return groupBy === LibraryGroupByType.None || groupBy === LibraryGroupByType.Group;
};

export const createBookSorter = (sortBy: string, uiLanguage: string) => (a: Book, b: Book) => {
  switch (sortBy) {
    case LibrarySortByType.Title:
      const aTitle = formatTitle(a.title);
      const bTitle = formatTitle(b.title);
      return aTitle.localeCompare(bTitle, uiLanguage || navigator.language);
    case LibrarySortByType.Author:
      const aAuthors = formatAuthors(a.author, a?.primaryLanguage || 'en', true);
      const bAuthors = formatAuthors(b.author, b?.primaryLanguage || 'en', true);
      return aAuthors.localeCompare(bAuthors, uiLanguage || navigator.language);
    case LibrarySortByType.Updated:
      return new Date(a.updatedAt).getTime() - new Date(b.updatedAt).getTime();
    case LibrarySortByType.Created:
      return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
    case LibrarySortByType.Format:
      return a.format.localeCompare(b.format, uiLanguage || navigator.language);
    case LibrarySortByType.Progress:
      return (getProgressPercentage(a) ?? 0) - (getProgressPercentage(b) ?? 0);
    case LibrarySortByType.Series:
      return (a.metadata?.seriesIndex || 0) - (b.metadata?.seriesIndex || 0);
    case LibrarySortByType.Published:
      const aPublished = a.metadata?.published || '0001-01-01';
      const bPublished = b.metadata?.published || '0001-01-01';

      // Handle cases where published date might not exist
      if (!aPublished && !bPublished) return 0;
      if (!aPublished) return 1; // Books without published date go to the end
      if (!bPublished) return -1;

      // Try to parse dates - handle various date formats
      const aDate = new Date(aPublished).getTime();
      const bDate = new Date(bPublished).getTime();

      // If dates are invalid (NaN), fall back to string comparison
      if (isNaN(aDate) && isNaN(bDate)) {
        return aPublished.localeCompare(bPublished, uiLanguage || navigator.language);
      }
      if (isNaN(aDate)) return 1;
      if (isNaN(bDate)) return -1;

      return aDate - bDate;
    default:
      return new Date(a.updatedAt).getTime() - new Date(b.updatedAt).getTime();
  }
};

export const getBreadcrumbs = (currentPath: string) => {
  if (!currentPath) return [];
  const segments = currentPath.split('/');
  return segments.map((segment, index) => ({
    name: segment,
    path: segments.slice(0, index + 1).join('/'),
  }));
};

/**
 * Parse a combined author string into individual author names.
 * Handles common separators like ", ", " & ", " and ".
 */
export const parseAuthors = (authorString: string): string[] => {
  if (!authorString || !authorString.trim()) {
    return [];
  }

  // Split by common separators: comma, ampersand, "and"
  // Use regex to handle variations with different spacing
  const authors = authorString
    .split(/\s*(?:,|&|\band\b)\s*/i)
    .map((author) => author.trim())
    .filter((author) => author.length > 0);

  return authors;
};

/**
 * Create groups from books based on the groupBy setting.
 * Returns a mix of BooksGroup and ungrouped Book items.
 */
export const createBookGroups = (
  books: Book[],
  groupBy: LibraryGroupByType,
): (Book | BooksGroup)[] => {
  // Filter out deleted books
  const activeBooks = books.filter((book) => !book.deletedAt);

  if (groupBy === LibraryGroupByType.None) {
    return activeBooks;
  }

  if (groupBy === LibraryGroupByType.Series) {
    return createSeriesGroups(activeBooks);
  }

  if (groupBy === LibraryGroupByType.Author) {
    return createAuthorGroups(activeBooks);
  }

  // 'group' mode is handled separately by generateBookshelfItems
  return activeBooks;
};

/**
 * Group books by series metadata.
 * Books without series appear as individual items.
 */
const createSeriesGroups = (books: Book[]): (Book | BooksGroup)[] => {
  const seriesMap = new Map<string, Book[]>();
  const ungroupedBooks: Book[] = [];

  for (const book of books) {
    const seriesName = book.metadata?.series?.trim();

    if (seriesName) {
      const existing = seriesMap.get(seriesName);
      if (existing) {
        existing.push(book);
      } else {
        seriesMap.set(seriesName, [book]);
      }
    } else {
      ungroupedBooks.push(book);
    }
  }

  const groups: BooksGroup[] = Array.from(seriesMap.entries()).map(([seriesName, seriesBooks]) => ({
    id: md5Fingerprint(`series:${seriesName}`),
    name: seriesName,
    displayName: seriesName,
    books: seriesBooks,
    updatedAt: Math.max(...seriesBooks.map((b) => b.updatedAt)),
  }));

  return [...groups, ...ungroupedBooks];
};

/**
 * Group books by author.
 * Books with multiple authors appear in ALL matching author groups.
 * Books without author appear as individual items.
 */
const createAuthorGroups = (books: Book[]): (Book | BooksGroup)[] => {
  const authorMap = new Map<string, Book[]>();
  const ungroupedBooks: Book[] = [];

  for (const book of books) {
    const authorString = book.author?.trim();

    if (!authorString) {
      ungroupedBooks.push(book);
      continue;
    }

    const authors = parseAuthors(authorString);

    if (authors.length === 0) {
      ungroupedBooks.push(book);
      continue;
    }

    // Add book to each author's group
    for (const author of authors) {
      const existing = authorMap.get(author);
      if (existing) {
        existing.push(book);
      } else {
        authorMap.set(author, [book]);
      }
    }
  }

  const groups: BooksGroup[] = Array.from(authorMap.entries()).map(([authorName, authorBooks]) => ({
    id: md5Fingerprint(`author:${authorName}`),
    name: authorName,
    displayName: authorName,
    books: authorBooks,
    updatedAt: Math.max(...authorBooks.map((b) => b.updatedAt)),
  }));

  return [...groups, ...ungroupedBooks];
};

/**
 * Create a sorter for books within a group.
 * For series groups: sort by seriesIndex first (always ascending), then by global sort for items without index.
 * For author groups: follow global sort setting.
 * @param sortAscending - When true (default), sort direction is ascending. Series index is always
 *   ascending regardless of this flag; the flag only affects the fallback sort for books without
 *   series index and non-series groupings.
 */
export const createWithinGroupSorter =
  (
    groupBy: LibraryGroupByType,
    sortBy: LibrarySortByType,
    uiLanguage: string,
    sortAscending: boolean = true,
  ) =>
  (a: Book, b: Book): number => {
    const sortDirection = sortAscending ? 1 : -1;

    if (groupBy === LibraryGroupByType.Series) {
      const aIndex = a.metadata?.seriesIndex;
      const bIndex = b.metadata?.seriesIndex;

      // Both have series index - always sort ascending by index
      if (aIndex != null && bIndex != null) {
        return aIndex - bIndex;
      }

      // Only one has series index - the one with index comes first
      if (aIndex != null) return -1;
      if (bIndex != null) return 1;

      // Neither has series index - fall back to global sort with direction
      return createBookSorter(sortBy, uiLanguage)(a, b) * sortDirection;
    }

    // For author and other groupings, use global sort with direction
    return createBookSorter(sortBy, uiLanguage)(a, b) * sortDirection;
  };

/**
 * Get the sort value from a book for comparison with groups.
 */
export const getBookSortValue = (book: Book, sortBy: LibrarySortByType): number | string => {
  switch (sortBy) {
    case LibrarySortByType.Title:
      return formatTitle(book.title);

    case LibrarySortByType.Author:
      return formatAuthors(book.author, book?.primaryLanguage || 'en', true);

    case LibrarySortByType.Updated:
      return book.updatedAt;

    case LibrarySortByType.Created:
      return book.createdAt;

    case LibrarySortByType.Format:
      return book.format;

    case LibrarySortByType.Progress:
      return getProgressPercentage(book) ?? 0;

    case LibrarySortByType.Published: {
      const published = book.metadata?.published;
      if (!published) return 0;
      const publishedTime = new Date(published).getTime();
      return isNaN(publishedTime) ? 0 : publishedTime;
    }

    default:
      return book.updatedAt;
  }
};

/**
 * Get the aggregate sort value from a group for sorting groups.
 */
export const getGroupSortValue = (
  group: BooksGroup,
  sortBy: LibrarySortByType,
  groupBy?: LibraryGroupByType,
): number | string => {
  const books = group.books;

  if (books.length === 0) {
    return sortBy === LibrarySortByType.Title ||
      sortBy === LibrarySortByType.Series ||
      sortBy === LibrarySortByType.Author ||
      sortBy === LibrarySortByType.Format
      ? group.name
      : 0;
  }

  switch (sortBy) {
    case LibrarySortByType.Title:
    case LibrarySortByType.Series:
    case LibrarySortByType.Format:
      return group.name;

    case LibrarySortByType.Author: {
      if (groupBy === LibraryGroupByType.Author) {
        // Author group: format the group name (single author) with last-name-first
        return formatAuthors(group.name, 'en', true);
      }
      if (groupBy === LibraryGroupByType.Series) {
        // Series group: use the first book's author for sorting
        const firstBook = books[0]!;
        return formatAuthors(firstBook.author, firstBook.primaryLanguage || 'en', true);
      }
      // Custom/other groups: fall back to group name
      return group.name;
    }

    case LibrarySortByType.Updated:
      // Return the most recent updatedAt
      return Math.max(...books.map((b) => b.updatedAt));

    case LibrarySortByType.Created:
      // Return the most recent createdAt
      return Math.max(...books.map((b) => b.createdAt));

    case LibrarySortByType.Progress:
      // Return the highest reading progress within the group
      return Math.max(...books.map((b) => getProgressPercentage(b) ?? 0));

    case LibrarySortByType.Published: {
      // Return the most recent published date
      const publishedDates = books
        .map((b) => b.metadata?.published)
        .filter((d): d is string => !!d)
        .map((d) => new Date(d).getTime())
        .filter((t) => !isNaN(t));

      return publishedDates.length > 0 ? Math.max(...publishedDates) : 0;
    }

    default:
      return Math.max(...books.map((b) => b.updatedAt));
  }
};

/**
 * Compare two sort values (string or number) for sorting.
 */
export const compareSortValues = (
  aValue: number | string,
  bValue: number | string,
  uiLanguage: string,
): number => {
  // String comparison for text-based sorts
  if (typeof aValue === 'string' && typeof bValue === 'string') {
    return aValue.localeCompare(bValue, uiLanguage || navigator.language);
  }

  // Numeric comparison for date-based sorts
  if (typeof aValue === 'number' && typeof bValue === 'number') {
    return aValue - bValue;
  }

  return 0;
};

/**
 * Create a sorter for groups themselves based on sort criteria.
 */
export const createGroupSorter =
  (sortBy: LibrarySortByType, uiLanguage: string, groupBy?: LibraryGroupByType) =>
  (a: BooksGroup, b: BooksGroup): number => {
    const aValue = getGroupSortValue(a, sortBy, groupBy);
    const bValue = getGroupSortValue(b, sortBy, groupBy);

    // String comparison for text-based sorts
    if (typeof aValue === 'string' && typeof bValue === 'string') {
      return aValue.localeCompare(bValue, uiLanguage || navigator.language);
    }

    // Numeric comparison for date-based sorts
    if (typeof aValue === 'number' && typeof bValue === 'number') {
      return aValue - bValue;
    }

    return 0;
  };
