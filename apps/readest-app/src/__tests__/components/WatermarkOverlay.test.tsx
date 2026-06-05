/**
 * Tests for the reader watermark overlay (PRD
 * `05-19-disable-export-and-add-reading-watermark`, PR3).
 *
 * The overlay is the iSungrow private deployment's mitigation for screenshot
 * exfiltration of corporate books — every screenshot must carry the viewer's
 * userNo. These tests pin down the load-bearing behaviors:
 *   - Identity sourcing (`userNo` first, `userCode.slice(0, 8)` fallback,
 *     nothing without a user). See PRD AC-8.
 *   - Z-index sits between HeaderBar (10) and Dialogs (50), per PRD.
 *   - `pointer-events: none` so reading interactions pass through (AC-7).
 *   - HTML escape of the text before it lands inside <text> in the SVG
 *     data URI (defense in depth — current userNos are alphanumeric but
 *     the field could change).
 *   - MutationObserver restores the overlay's `display:none` style mutation
 *     (AC-5: removing/hiding via DevTools must self-heal within 1s).
 *   - Theme reactivity: dark mode flips the SVG text color to white (AC-9).
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';

vi.mock('@/context/AuthContext', () => ({
  useAuth: vi.fn(),
}));
vi.mock('@/store/themeStore', () => ({
  useThemeStore: vi.fn(),
}));

import WatermarkOverlay from '@/app/reader/components/WatermarkOverlay';
import { useAuth } from '@/context/AuthContext';
import { useThemeStore } from '@/store/themeStore';

type IdentityShape = {
  userCode?: string;
  userNo?: string;
};

const setAuth = (user: IdentityShape | null) => {
  vi.mocked(useAuth).mockReturnValue({
    user: user as unknown as ReturnType<typeof useAuth>['user'],
    token: null,
    login: vi.fn(),
    logout: vi.fn(),
    refresh: vi.fn(),
  });
};

const setTheme = (isDarkMode: boolean) => {
  vi.mocked(useThemeStore).mockImplementation((selector: unknown) =>
    (selector as (s: { isDarkMode: boolean }) => unknown)({ isDarkMode }),
  );
};

beforeEach(() => {
  setAuth(null);
  setTheme(false);
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const queryOverlay = (container: HTMLElement): HTMLDivElement | null =>
  container.querySelector<HTMLDivElement>('[data-testid="watermark-overlay"]');

describe('WatermarkOverlay', () => {
  it('renders nothing when user is null', () => {
    setAuth(null);
    const { container } = render(<WatermarkOverlay />);
    expect(queryOverlay(container)).toBeNull();
  });

  it('renders nothing when both userNo and userCode are absent', () => {
    setAuth({});
    const { container } = render(<WatermarkOverlay />);
    expect(queryOverlay(container)).toBeNull();
  });

  it('uses userNo when present', () => {
    setAuth({ userNo: 'E12345', userCode: 'codeXYZ' });
    const { container } = render(<WatermarkOverlay />);
    const overlay = queryOverlay(container);
    expect(overlay).not.toBeNull();
    const bgImage = overlay!.style.backgroundImage;
    expect(bgImage).toContain('data:image/svg+xml');
    // Decoded form should contain E12345; the data URI is encodeURIComponent'd.
    expect(decodeURIComponent(bgImage)).toContain('E12345');
  });

  it('falls back to userCode.slice(0, 8) when userNo is missing', () => {
    setAuth({ userCode: 'abcdefghijkl' });
    const { container } = render(<WatermarkOverlay />);
    const overlay = queryOverlay(container);
    expect(overlay).not.toBeNull();
    const decoded = decodeURIComponent(overlay!.style.backgroundImage);
    expect(decoded).toContain('abcdefgh');
    expect(decoded).not.toContain('ijkl');
  });

  it('falls back to userCode.slice(0, 8) when userNo is an empty string', () => {
    setAuth({ userNo: '', userCode: 'abcdefghijkl' });
    const { container } = render(<WatermarkOverlay />);
    const overlay = queryOverlay(container);
    expect(overlay).not.toBeNull();
    const decoded = decodeURIComponent(overlay!.style.backgroundImage);
    expect(decoded).toContain('abcdefgh');
  });

  it('sets pointer-events: none so reading interactions are not blocked', () => {
    setAuth({ userNo: 'E1' });
    const { container } = render(<WatermarkOverlay />);
    const overlay = queryOverlay(container);
    expect(overlay).not.toBeNull();
    expect(overlay!.style.pointerEvents).toBe('none');
  });

  it('places z-index between HeaderBar (10) and Dialogs (50) — z=15', () => {
    setAuth({ userNo: 'E1' });
    const { container } = render(<WatermarkOverlay />);
    const overlay = queryOverlay(container);
    expect(overlay).not.toBeNull();
    expect(overlay!.style.zIndex).toBe('15');
  });

  it('disables user-select on the overlay', () => {
    setAuth({ userNo: 'E1' });
    const { container } = render(<WatermarkOverlay />);
    const overlay = queryOverlay(container);
    expect(overlay).not.toBeNull();
    expect(overlay!.style.userSelect).toBe('none');
  });

  it('HTML-escapes < and & before embedding in the SVG <text>', () => {
    // No realistic userNo contains these chars today, but the overlay is
    // a security primitive — it must not become an XSS vector if a future
    // identity field is more permissive.
    setAuth({ userNo: '<x&y>' });
    const { container } = render(<WatermarkOverlay />);
    const overlay = queryOverlay(container);
    expect(overlay).not.toBeNull();
    const decoded = decodeURIComponent(overlay!.style.backgroundImage);
    // Raw `<x` would terminate the <text> element. We expect the entities.
    expect(decoded).toContain('&lt;x&amp;y&gt;');
    expect(decoded).not.toContain('<x&y>');
  });

  it('renders an SVG-pattern data URI (well-formed background-image)', () => {
    setAuth({ userNo: 'E12345' });
    const { container } = render(<WatermarkOverlay />);
    const overlay = queryOverlay(container);
    expect(overlay).not.toBeNull();
    const bg = overlay!.style.backgroundImage;
    expect(bg.startsWith('url(')).toBe(true);
    const decoded = decodeURIComponent(bg);
    expect(decoded).toContain('<svg');
    expect(decoded).toContain('<pattern');
    expect(decoded).toContain('patternUnits="userSpaceOnUse"');
    expect(decoded).toContain('patternTransform="rotate(-30)"');
    expect(decoded).toContain('<text');
  });

  it('tiles an even multi-row/column lattice (seamless, no blank patches)', () => {
    // Regression guard: the original implementation drew a single <text> inside
    // one rotated tile, leaving most of the tile blank — an *uneven* sparseness
    // with empty patches in the middle. The watermark is intentionally sparse
    // for readability, but it must stay EVEN: a real multi-row / multi-column
    // lattice that tiles seamlessly under CSS `repeat`, not one diagonal band.
    setAuth({ userNo: 'E12345' });
    const { container } = render(<WatermarkOverlay />);
    const overlay = queryOverlay(container);
    expect(overlay).not.toBeNull();
    const decoded = decodeURIComponent(overlay!.style.backgroundImage);

    const textCount = (decoded.match(/<text\b/g) ?? []).length;
    // Many text instances (a 2D lattice with an over-drawn wrap ring), not one.
    expect(textCount).toBeGreaterThan(8);
    // The lattice spans multiple distinct rows (varying y) and columns
    // (varying x), confirming 2D coverage rather than a single diagonal band.
    const ys = new Set([...decoded.matchAll(/<text[^>]*\sy="(-?\d+)"/g)].map((m) => m[1]));
    const xs = new Set([...decoded.matchAll(/<text[^>]*\sx="(-?\d+)"/g)].map((m) => m[1]));
    expect(ys.size).toBeGreaterThan(2);
    expect(xs.size).toBeGreaterThan(2);
  });

  it('declares a pattern tile whose size is a whole number of lattice cells', () => {
    // Seamlessness depends on the tile being an exact multiple of the lattice
    // period; an off-by-a-bit tile would re-introduce a visible seam under
    // CSS repeat. Pin the documented geometry (440×480 = 220×2 by 120×4).
    setAuth({ userNo: 'E12345' });
    const { container } = render(<WatermarkOverlay />);
    const decoded = decodeURIComponent(queryOverlay(container)!.style.backgroundImage);
    expect(decoded).toContain('<pattern id="wm" width="440" height="480"');
    expect(decoded).toContain('<svg xmlns="http://www.w3.org/2000/svg" width="440" height="480"');
  });

  it('uses white text in dark mode and dark text in light mode', () => {
    setAuth({ userNo: 'E12345' });
    setTheme(false);
    const light = render(<WatermarkOverlay />);
    const lightDecoded = decodeURIComponent(queryOverlay(light.container)!.style.backgroundImage);
    light.unmount();

    setTheme(true);
    const dark = render(<WatermarkOverlay />);
    const darkDecoded = decodeURIComponent(queryOverlay(dark.container)!.style.backgroundImage);

    // Light mode: dark text (#000 or similar dark hex). Dark mode: white.
    expect(lightDecoded).toMatch(/fill="#(0{3,6})"/);
    expect(darkDecoded).toMatch(/fill="#(f{3,6}|F{3,6})"/i);
  });

  it('MutationObserver restores display when a hostile script hides the overlay', async () => {
    setAuth({ userNo: 'E12345' });
    const { container } = render(<WatermarkOverlay />);
    const overlay = queryOverlay(container)!;
    expect(overlay.style.display).not.toBe('none');

    await act(async () => {
      overlay.style.display = 'none';
      // Wait a microtask for MutationObserver to fire.
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    // After observer fires, the inline style.display should NOT be 'none'.
    expect(overlay.style.display).not.toBe('none');
  });

  it('MutationObserver restores visibility/opacity when blanked out', async () => {
    setAuth({ userNo: 'E12345' });
    const { container } = render(<WatermarkOverlay />);
    const overlay = queryOverlay(container)!;

    await act(async () => {
      overlay.style.visibility = 'hidden';
      overlay.style.opacity = '0';
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(overlay.style.visibility).not.toBe('hidden');
    expect(overlay.style.opacity).not.toBe('0');
  });
});
