import { describe, it, expect } from 'vitest';

import { generateCoverPalette } from '@/utils/coverColor';

describe('generateCoverPalette', () => {
  it('is deterministic for the same title/author', () => {
    const a = generateCoverPalette('The Pragmatic Programmer', 'Andy Hunt');
    const b = generateCoverPalette('The Pragmatic Programmer', 'Andy Hunt');
    expect(a).toEqual(b);
  });

  it('produces different hues for different books (one book, one colour)', () => {
    const a = generateCoverPalette('Book One', 'Author A');
    const b = generateCoverPalette('Book Two', 'Author B');
    expect(a.hue).not.toBe(b.hue);
  });

  it('keeps the hue within the colour wheel range', () => {
    for (const title of ['', 'A', '红楼梦', 'a-very-long-title-with-many-words-indeed']) {
      const palette = generateCoverPalette(title);
      expect(palette.hue).toBeGreaterThanOrEqual(0);
      expect(palette.hue).toBeLessThan(360);
    }
  });

  it('emits valid hsl() strings for every colour slot', () => {
    const palette = generateCoverPalette('Some Book', 'Some Author');
    const hsl = /^hsl\(\d+,\s*\d+%,\s*\d+%\)$/;
    expect(palette.gradientTop).toMatch(hsl);
    expect(palette.gradientBottom).toMatch(hsl);
    expect(palette.titleColor).toMatch(hsl);
    expect(palette.subtitleColor).toMatch(hsl);
    expect(palette.spineColor).toMatch(hsl);
  });

  it('falls back to a stable palette when the title is empty', () => {
    const a = generateCoverPalette('');
    const b = generateCoverPalette('', '');
    expect(a).toEqual(b);
    expect(a.hue).toBeGreaterThanOrEqual(0);
  });

  it('keeps the title text darker than the gradient top (readable contrast)', () => {
    // Title lightness is fixed at 22%; the lightest the top stop ever gets is
    // 90%. A simple lightness gap check guards against a regression that would
    // make the placeholder text wash out.
    const palette = generateCoverPalette('Contrast Check', 'Tester');
    const lightness = (hsl: string) => Number(hsl.match(/,\s*(\d+)%\)$/)?.[1] ?? '0');
    expect(lightness(palette.titleColor)).toBeLessThan(lightness(palette.gradientTop) - 40);
  });
});
