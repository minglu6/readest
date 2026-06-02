/**
 * B4a — generateCoverImageUrl local-vs-remote precedence.
 *
 * Bug: admin-synced books with no real local cover got an empty/0x0 blob URL
 * from getCoverImageBlobUrl (the local cover file was missing or zero-byte),
 * and that empty blob masked the real platform-served cover_url.
 *
 * Fix: only use the local cover blob/file when a real, non-empty local cover
 * file exists; otherwise fall back to the stable platform cover URL
 * (book.coverUrl, e.g. /api/storage/cover?hash=…).
 */
import { describe, expect, it, vi } from 'vitest';
import type { BaseDir, FileInfo, FileSystem } from '@/types/system';
import type { Book } from '@/types/book';
import { generateCoverImageUrl, type CoverContext } from '@/services/bookService';

const REMOTE_COVER = '/api/storage/cover?hash=f6dd04bc';

const baseBook: Book = {
  hash: 'f6dd04bc',
  format: 'PDF',
  title: 'Sample Alice',
  author: 'Lewis Carroll',
  createdAt: 1,
  updatedAt: 1,
};

function makeFs(opts: { exists: boolean; size: number; throwStats?: boolean }): FileSystem {
  const fs = {
    exists: vi.fn(async (_p: string, _b: BaseDir) => opts.exists),
    stats: vi.fn(async (_p: string, _b: BaseDir): Promise<FileInfo> => {
      if (opts.throwStats) throw new Error('no stats');
      return {
        isFile: true,
        isDirectory: false,
        size: opts.size,
        mtime: null,
        atime: null,
        birthtime: null,
      };
    }),
    getBlobURL: vi.fn(async (_p: string, _b: BaseDir) => 'blob:local-cover'),
    getURL: vi.fn((_p: string) => 'file:local-cover'),
  } as unknown as FileSystem;
  return fs;
}

function makeCtx(fs: FileSystem, appPlatform: 'web' | 'tauri' = 'web'): CoverContext {
  return { fs, appPlatform, localBooksDir: '/books' };
}

describe('generateCoverImageUrl (B4a local-vs-remote)', () => {
  it('uses the local blob when a real, non-empty local cover exists (web)', async () => {
    const fs = makeFs({ exists: true, size: 12345 });
    const url = await generateCoverImageUrl(makeCtx(fs), { ...baseBook, coverUrl: REMOTE_COVER });
    expect(url).toBe('blob:local-cover');
    expect(fs.getBlobURL).toHaveBeenCalled();
  });

  it('falls back to remote coverUrl when the local cover file is missing', async () => {
    const fs = makeFs({ exists: false, size: 0 });
    const url = await generateCoverImageUrl(makeCtx(fs), { ...baseBook, coverUrl: REMOTE_COVER });
    expect(url).toBe(REMOTE_COVER);
    expect(fs.getBlobURL).not.toHaveBeenCalled();
  });

  it('falls back to remote coverUrl when the local cover file is empty (0 bytes)', async () => {
    const fs = makeFs({ exists: true, size: 0 });
    const url = await generateCoverImageUrl(makeCtx(fs), { ...baseBook, coverUrl: REMOTE_COVER });
    expect(url).toBe(REMOTE_COVER);
    expect(fs.getBlobURL).not.toHaveBeenCalled();
  });

  it('falls back to remote coverUrl when stats throws (treat as no local cover)', async () => {
    const fs = makeFs({ exists: true, size: 1, throwStats: true });
    const url = await generateCoverImageUrl(makeCtx(fs), { ...baseBook, coverUrl: REMOTE_COVER });
    expect(url).toBe(REMOTE_COVER);
  });

  it('falls back to the legacy local URL when neither local cover nor coverUrl exist', async () => {
    const fs = makeFs({ exists: false, size: 0 });
    const url = await generateCoverImageUrl(makeCtx(fs), baseBook);
    // No real local cover, no remote — getBlobURL returns its placeholder.
    expect(url).toBe('blob:local-cover');
  });

  it('uses the local file URL for tauri when a real local cover exists', async () => {
    const fs = makeFs({ exists: true, size: 999 });
    const url = await generateCoverImageUrl(makeCtx(fs, 'tauri'), {
      ...baseBook,
      coverUrl: REMOTE_COVER,
    });
    expect(url).toBe('file:local-cover');
    expect(fs.getURL).toHaveBeenCalled();
  });

  it('falls back to remote coverUrl on tauri when no real local cover exists', async () => {
    const fs = makeFs({ exists: false, size: 0 });
    const url = await generateCoverImageUrl(makeCtx(fs, 'tauri'), {
      ...baseBook,
      coverUrl: REMOTE_COVER,
    });
    expect(url).toBe(REMOTE_COVER);
    expect(fs.getURL).not.toHaveBeenCalled();
  });
});
