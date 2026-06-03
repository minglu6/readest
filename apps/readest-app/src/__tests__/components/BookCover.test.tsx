import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup } from '@testing-library/react';

import BookCover from '@/components/BookCover';
import { Book } from '@/types/book';

vi.mock('next/image', () => ({
  __esModule: true,
  default: (props: Record<string, unknown>) => {
    // biome-ignore lint/a11y/useAltText: test mock; alt comes from spread props
    return <img {...props} />;
  },
}));

afterEach(cleanup);

const makeBook = (overrides?: Partial<Book>): Book =>
  ({
    hash: 'abc123',
    title: 'Test Book',
    author: 'Test Author',
    format: 'epub',
    coverImageUrl: 'https://example.com/cover.jpg',
    ...overrides,
  }) as Book;

describe('BookCover', () => {
  it('passes loading="lazy" to crop-mode Image', () => {
    const { container } = render(<BookCover book={makeBook()} coverFit='crop' />);
    const img = container.querySelector('img.cover-image');
    expect(img).toBeTruthy();
    expect(img?.getAttribute('loading')).toBe('lazy');
  });

  it('passes loading="lazy" to fit-mode Image', () => {
    const { container } = render(<BookCover book={makeBook()} coverFit='fit' />);
    const img = container.querySelector('img.cover-image');
    expect(img).toBeTruthy();
    expect(img?.getAttribute('loading')).toBe('lazy');
  });

  it('falls back to metadata.author on the fallback cover when book.author is empty', () => {
    const book = makeBook({
      author: '',
      coverImageUrl: undefined,
      metadata: { author: 'Edited Author' } as Book['metadata'],
    });
    const { container } = render(<BookCover book={book} coverFit='crop' />);
    const fallback = container.querySelector('.fallback-cover');
    expect(fallback?.textContent).toContain('Edited Author');
  });

  // A1 cover fallback: when no cover URL exists, we must NOT mount <Image> with
  // an `undefined` src (it throws in Next and leaves a broken/blank image).
  // Instead render the fallback directly and keep it visible.
  describe('A1: no cover URL', () => {
    it('does not render a cover <img> in crop mode when both URLs are missing', () => {
      const book = makeBook({ coverImageUrl: undefined, metadata: undefined });
      const { container } = render(<BookCover book={book} coverFit='crop' />);
      expect(container.querySelector('img.cover-image')).toBeNull();
    });

    it('does not render a cover <img> in fit mode when both URLs are missing', () => {
      const book = makeBook({ coverImageUrl: undefined, metadata: undefined });
      const { container } = render(<BookCover book={book} coverFit='fit' />);
      expect(container.querySelector('img.cover-image')).toBeNull();
    });

    it('shows the title fallback (not invisible) when there is no cover URL', () => {
      const book = makeBook({
        title: 'No Cover Book',
        coverImageUrl: null,
        metadata: undefined,
      });
      const { container } = render(<BookCover book={book} coverFit='crop' />);
      const fallback = container.querySelector('.fallback-cover');
      expect(fallback).toBeTruthy();
      expect(fallback?.classList.contains('invisible')).toBe(false);
      expect(fallback?.textContent).toContain('No Cover Book');
    });

    it('treats an empty-string coverImageUrl as missing (no <img>)', () => {
      const book = makeBook({ coverImageUrl: '', metadata: undefined });
      const { container } = render(<BookCover book={book} coverFit='crop' />);
      expect(container.querySelector('img.cover-image')).toBeNull();
    });
  });

  // Generative placeholder cover: when there is no real art the fallback paints
  // a stable, title-derived gradient (not a flat white card) plus a left spine.
  describe('generative placeholder fallback', () => {
    const noCover = (overrides?: Partial<Book>): Book =>
      makeBook({ coverImageUrl: undefined, metadata: undefined, ...overrides });

    it('paints an inline gradient background on the fallback', () => {
      const { container } = render(<BookCover book={noCover()} coverFit='crop' />);
      const fallback = container.querySelector<HTMLDivElement>('.fallback-cover');
      expect(fallback).toBeTruthy();
      expect(fallback?.style.backgroundImage).toContain('linear-gradient');
      // jsdom normalises inline hsl() to rgb(); just assert a colour is set.
      expect(fallback?.style.backgroundColor).toBeTruthy();
    });

    it('renders both the title and author on the placeholder', () => {
      const { container } = render(
        <BookCover
          book={noCover({ title: 'Hashed Title', author: 'Some Author' })}
          coverFit='crop'
        />,
      );
      const fallback = container.querySelector('.fallback-cover');
      expect(fallback?.textContent).toContain('Hashed Title');
      expect(fallback?.textContent).toContain('Some Author');
    });

    it('uses the same gradient for the same book (stable, one book one colour)', () => {
      const a = render(<BookCover book={noCover({ title: 'Stable' })} coverFit='crop' />);
      const aBg =
        a.container.querySelector<HTMLDivElement>('.fallback-cover')?.style.backgroundImage;
      cleanup();
      const b = render(<BookCover book={noCover({ title: 'Stable' })} coverFit='crop' />);
      const bBg =
        b.container.querySelector<HTMLDivElement>('.fallback-cover')?.style.backgroundImage;
      expect(aBg).toBe(bBg);
      expect(aBg).toBeTruthy();
    });
  });

  describe('A1: cover URL present', () => {
    it('renders an <img> with a defined src equal to coverImageUrl', () => {
      const book = makeBook({ coverImageUrl: 'https://example.com/c.jpg' });
      const { container } = render(<BookCover book={book} coverFit='crop' />);
      const img = container.querySelector('img.cover-image');
      expect(img).toBeTruthy();
      const src = img?.getAttribute('src');
      expect(src).toBe('https://example.com/c.jpg');
      expect(src).not.toBe('undefined');
      expect(src).not.toBeNull();
    });

    it('prefers metadata.coverImageUrl over book.coverImageUrl', () => {
      const book = makeBook({
        coverImageUrl: 'https://example.com/local.jpg',
        metadata: { coverImageUrl: 'https://example.com/remote.jpg' } as Book['metadata'],
      });
      const { container } = render(<BookCover book={book} coverFit='crop' />);
      const img = container.querySelector('img.cover-image');
      expect(img?.getAttribute('src')).toBe('https://example.com/remote.jpg');
    });
  });
});
