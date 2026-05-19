import { describe, test, expect, vi, beforeEach } from 'vitest';
import type { BaseDir, FileSystem } from '@/types/system';
import { clearLocalLibraryMetadata } from '@/services/libraryService';

function createMockFs(): FileSystem {
  return {
    resolvePath: vi.fn().mockReturnValue({
      baseDir: 0,
      basePrefix: async () => '/base',
      fp: 'path',
      base: 'Books' as BaseDir,
    }),
    getURL: vi.fn().mockReturnValue('url'),
    getBlobURL: vi.fn().mockResolvedValue('blob:url'),
    getImageURL: vi.fn().mockResolvedValue('image:url'),
    openFile: vi.fn().mockResolvedValue(new File(['content'], 'test.epub')),
    copyFile: vi.fn().mockResolvedValue(undefined),
    readFile: vi.fn().mockResolvedValue('content'),
    writeFile: vi.fn().mockResolvedValue(undefined),
    removeFile: vi.fn().mockResolvedValue(undefined),
    readDir: vi.fn().mockResolvedValue([]),
    createDir: vi.fn().mockResolvedValue(undefined),
    removeDir: vi.fn().mockResolvedValue(undefined),
    exists: vi.fn().mockResolvedValue(true),
    stats: vi.fn().mockResolvedValue({
      isFile: true,
      isDirectory: false,
      size: 100,
      mtime: null,
      atime: null,
      birthtime: null,
    }),
    getPrefix: vi.fn().mockResolvedValue('/base/books'),
  };
}

describe('clearLocalLibraryMetadata', () => {
  let fs: FileSystem;

  beforeEach(() => {
    fs = createMockFs();
  });

  test('removes library.json and library.json.bak when both exist', async () => {
    vi.mocked(fs.exists).mockResolvedValue(true);

    await clearLocalLibraryMetadata(fs);

    expect(fs.removeFile).toHaveBeenCalledWith('library.json', 'Books');
    expect(fs.removeFile).toHaveBeenCalledWith('library.json.bak', 'Books');
  });

  test('skips files that do not exist (idempotent)', async () => {
    vi.mocked(fs.exists).mockResolvedValue(false);

    await clearLocalLibraryMetadata(fs);

    expect(fs.removeFile).not.toHaveBeenCalled();
  });

  test('does not touch binary files or preferences', async () => {
    vi.mocked(fs.exists).mockResolvedValue(true);

    await clearLocalLibraryMetadata(fs);

    // Only the two library metadata files. Settings live in 'Settings' base,
    // book binaries live under per-hash dirs — neither should be touched.
    const removeCalls = vi.mocked(fs.removeFile).mock.calls;
    expect(removeCalls.every(([, base]) => base === 'Books')).toBe(true);
    expect(
      removeCalls.every(([path]) => path === 'library.json' || path === 'library.json.bak'),
    ).toBe(true);
    expect(fs.removeDir).not.toHaveBeenCalled();
  });

  test('continues after a single removeFile failure (best-effort cleanup)', async () => {
    vi.mocked(fs.exists).mockResolvedValue(true);
    vi.mocked(fs.removeFile)
      .mockRejectedValueOnce(new Error('main file locked'))
      .mockResolvedValueOnce(undefined);
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    await expect(clearLocalLibraryMetadata(fs)).resolves.toBeUndefined();

    // Both files attempted even after the first one threw.
    expect(fs.removeFile).toHaveBeenCalledTimes(2);
    warnSpy.mockRestore();
  });
});

describe('BaseAppService.clearLocalLibraryMetadata', () => {
  test('delegates to libraryService and uses fs from the service', async () => {
    vi.resetModules();

    vi.doMock('@/services/settingsService', () => ({
      getDefaultViewSettings: vi.fn().mockReturnValue({ theme: 'light' }),
      loadSettings: vi
        .fn()
        .mockResolvedValue({ localBooksDir: 'books-dir', migrationVersion: 99999999 }),
      saveSettings: vi.fn().mockResolvedValue(undefined),
    }));
    vi.doMock('@/services/bookService', () => ({
      getCoverImageUrl: vi.fn(),
      getCoverImageBlobUrl: vi.fn(),
      getCachedImageUrl: vi.fn(),
      generateCoverImageUrl: vi.fn().mockResolvedValue('url'),
      updateCoverImage: vi.fn(),
      importBook: vi.fn(),
      exportBook: vi.fn(),
      refreshBookMetadata: vi.fn(),
      isBookAvailable: vi.fn(),
      getBookFileSize: vi.fn(),
      loadBookContent: vi.fn(),
      loadBookConfig: vi.fn(),
      fetchBookDetails: vi.fn(),
      saveBookConfig: vi.fn(),
      loadBookNav: vi.fn(),
      saveBookNav: vi.fn(),
    }));
    vi.doMock('@/services/cloudService', () => ({
      deleteBook: vi.fn(),
      uploadFileToCloud: vi.fn(),
      uploadReplicaFileToCloud: vi.fn(),
      downloadReplicaFileFromCloud: vi.fn(),
      deleteReplicaBundleFromCloud: vi.fn(),
      uploadBook: vi.fn(),
      downloadCloudFile: vi.fn(),
      downloadBookCovers: vi.fn(),
      downloadBook: vi.fn(),
    }));
    vi.doMock('@/services/fontService', () => ({ importFont: vi.fn(), deleteFont: vi.fn() }));
    vi.doMock('@/services/imageService', () => ({ importImage: vi.fn(), deleteImage: vi.fn() }));
    vi.doMock('@/services/dictionaries/dictionaryService', () => ({
      importDictionaries: vi.fn(),
      deleteDictionary: vi.fn(),
    }));
    vi.doMock('@/utils/book', () => ({
      getLibraryFilename: vi.fn().mockReturnValue('library.json'),
      getLibraryBackupFilename: vi.fn().mockReturnValue('library_backup.json'),
    }));
    vi.doMock('@/utils/misc', async (importOriginal) => {
      const original = await importOriginal<Record<string, unknown>>();
      return { ...original, getOSPlatform: vi.fn().mockReturnValue('macos') };
    });

    const clearLocalLibraryMetadataMock = vi.fn().mockResolvedValue(undefined);
    vi.doMock('@/services/libraryService', () => ({
      loadLibraryBooks: vi.fn().mockResolvedValue([]),
      saveLibraryBooks: vi.fn().mockResolvedValue(undefined),
      clearLocalLibraryMetadata: clearLocalLibraryMetadataMock,
    }));

    const { BaseAppService } = await import('@/services/appService');

    const fs = createMockFs();
    class TestSvc extends BaseAppService {
      fs = fs;
      resolvePath(fp: string, base: BaseDir) {
        return fs.resolvePath(fp, base);
      }
      async init() {}
      async setCustomRootDir() {}
      async selectDirectory() {
        return '';
      }
      async selectFiles() {
        return [];
      }
      async saveFile() {
        return true;
      }
      async ask() {
        return true;
      }
      async openDatabase() {
        return {} as never;
      }
    }

    const svc = new TestSvc();
    await svc.clearLocalLibraryMetadata();

    expect(clearLocalLibraryMetadataMock).toHaveBeenCalledTimes(1);
    expect(clearLocalLibraryMetadataMock).toHaveBeenCalledWith(fs);
  });
});
