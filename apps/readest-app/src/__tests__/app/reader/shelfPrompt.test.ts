import { describe, it, expect } from 'vitest';
import type { Book } from '@/types/book';
import { shouldPromptAddToShelf } from '@/app/reader/utils/shelfPrompt';

function makeBook(overrides: Partial<Book> = {}): Book {
  return {
    hash: 'hash1',
    format: 'EPUB',
    title: 'Test Book',
    author: 'Author',
    createdAt: 1000,
    updatedAt: 2000,
    ...overrides,
  };
}

describe('shouldPromptAddToShelf — WeRead add-to-shelf trigger decision', () => {
  it('prompts when an active close happens and the book is not yet on the shelf', () => {
    expect(shouldPromptAddToShelf(makeBook({ addedToShelfAt: undefined }))).toBe(true);
  });

  it('does NOT prompt when the book is already on the shelf', () => {
    expect(shouldPromptAddToShelf(makeBook({ addedToShelfAt: 1700000000000 }))).toBe(false);
  });

  it('does NOT prompt when there is no book (null/undefined)', () => {
    expect(shouldPromptAddToShelf(null)).toBe(false);
    expect(shouldPromptAddToShelf(undefined)).toBe(false);
  });

  it('still prompts for readonly/admin-pushed books that are not on the shelf', () => {
    // Admin-pushed (downloaded) books carry uploadedAt/coverUrl but no
    // addedToShelfAt until the user adopts them — they must still be promptable.
    const adminBook = makeBook({
      addedToShelfAt: undefined,
      uploadedAt: 1690000000000,
      coverUrl: '/api/storage/cover?hash=hash1',
    });
    expect(shouldPromptAddToShelf(adminBook)).toBe(true);
  });

  it('treats addedToShelfAt of 0 as not-on-shelf and prompts (defensive)', () => {
    // 0 is not a real "added" timestamp; presence semantics use truthiness.
    expect(shouldPromptAddToShelf(makeBook({ addedToShelfAt: 0 }))).toBe(true);
  });
});
