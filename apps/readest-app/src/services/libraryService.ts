import { FileSystem } from '@/types/system';
import { Book } from '@/types/book';
import { getLibraryFilename } from '@/utils/book';
import { safeLoadJSON, safeSaveJSON } from './persistence';

const COVER_CONCURRENCY = 20;

async function processInBatches<T>(
  items: T[],
  concurrency: number,
  fn: (item: T) => Promise<void>,
): Promise<void> {
  for (let i = 0; i < items.length; i += concurrency) {
    await Promise.all(items.slice(i, i + concurrency).map(fn));
  }
}

export async function loadLibraryBooks(
  fs: FileSystem,
  generateCoverImageUrl: (book: Book) => Promise<string>,
): Promise<Book[]> {
  const libraryFilename = getLibraryFilename();

  if (!(await fs.exists('', 'Books'))) {
    await fs.createDir('', 'Books', true);
  }

  const books = await safeLoadJSON<Book[]>(fs, libraryFilename, 'Books', []);

  await processInBatches(books, COVER_CONCURRENCY, async (book) => {
    book.coverImageUrl = await generateCoverImageUrl(book);
    book.updatedAt ??= book.lastUpdated || Date.now();
  });

  return books;
}

export async function saveLibraryBooks(fs: FileSystem, books: Book[]): Promise<void> {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const libraryBooks = books.map(({ coverImageUrl, ...rest }) => rest);
  await safeSaveJSON(fs, getLibraryFilename(), 'Books', libraryBooks);
}

/**
 * Remove the local library metadata (the `library.json` plus its
 * `library.json.bak` shadow written by `safeSaveJSON`). Used by the
 * logout flow so the next user's library hydration does not pull in
 * the previous user's books.
 *
 * Deliberately conservative scope:
 * - Touches only the metadata files under `Books`. Per-book binaries
 *   (epub/pdf), covers, configs, and nav caches live under
 *   `<hash>/...` and are NOT removed — re-login from the same account
 *   re-uses them; cross-account they're orphaned but harmless until
 *   the next import / sync prune.
 * - Reading preferences (font, view, layout) live in the `Settings`
 *   base dir and are not touched here.
 *
 * Idempotent: missing files are skipped. Per-file errors are logged
 * via `console.warn` but never thrown — logout cleanup is best-effort
 * across both files so a transient lock on `library.json` doesn't
 * leave `library.json.bak` behind.
 */
export async function clearLocalLibraryMetadata(fs: FileSystem): Promise<void> {
  const filename = getLibraryFilename();
  const targets = [filename, `${filename}.bak`];
  for (const target of targets) {
    try {
      if (await fs.exists(target, 'Books')) {
        await fs.removeFile(target, 'Books');
      }
    } catch (error) {
      // Swallow per-file errors but continue with the rest so a stuck
      // main file doesn't strand the backup (or vice versa).
      console.warn(`Failed to remove library metadata file ${target}:`, error);
    }
  }
}
