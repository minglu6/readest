'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from '@/context/AuthContext';
import { useThemeStore } from '@/store/themeStore';

/**
 * Reader watermark overlay (PRD `05-19-disable-export-and-add-reading-watermark`).
 *
 * iSungrow's private deployment treats every book as a corporate asset and
 * needs screenshots to be traceable back to a specific employee. This
 * component renders a half-transparent grid of the viewer's `userNo`
 * (with `userCode.slice(0, 8)` as a fallback for non-SSO accounts) over
 * the entire reading area. It is a *deterrent + forensic* primitive — not
 * DRM — paired with the export gating in PR1+PR2.
 *
 * Design notes:
 *  - The pattern is a SVG `<pattern>` data URI as the container's
 *    `background-image`. One <div> covers the area; no per-tile React
 *    nodes, no canvas, no Web Worker.
 *  - `pointer-events: none` and `user-select: none` so the overlay is
 *    invisible to reading interactions (PRD AC-7).
 *  - `z-index: 15` sits between HeaderBar/FooterBar (10) and Dialogs (50)
 *    so dialogs cover the watermark when active (correct UX) but headers
 *    do not (the watermark must be visible everywhere a reader can see).
 *  - A `MutationObserver` watches the overlay's own attribute changes
 *    (`style`, `class`, `hidden`) — anything that nukes display/visibility
 *    /opacity/transform gets imperatively restored. Re-applying via
 *    `setAttribute('style', ...)` wins the race against a hostile inline
 *    style mutation, where waiting for React to re-render would let the
 *    overlay stay hidden for a frame.
 *  - The overlay is theme-reactive: light mode → near-black text, dark
 *    mode → white text, both with `fill-opacity=0.08` so the watermark is
 *    almost invisible to a reader but captured by any screenshot.
 *
 * Out of scope (per PRD): admin/settings toggle, anti-screenshot DRM,
 * watermark on the bookshelf / detail / cover view. Reader only.
 */

const PATTERN_WIDTH = 200;
const PATTERN_HEIGHT = 100;
const FONT_SIZE = 14;
const FILL_OPACITY = 0.08;

// Match the canonical inline style so the MutationObserver can re-apply
// when a hostile script mutates one of these properties. Keep keys in the
// same camelCase shape we set via React for consistency.
const CANONICAL_STYLE: Record<string, string> = {
  position: 'absolute',
  inset: '0',
  pointerEvents: 'none',
  userSelect: 'none',
  zIndex: '15',
  display: 'block',
  visibility: 'visible',
  opacity: '1',
  transform: 'none',
};

const escapeHtml = (input: string): string =>
  input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const buildPatternUrl = (text: string, fillColor: string): string => {
  const safe = escapeHtml(text);
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${PATTERN_WIDTH}" height="${PATTERN_HEIGHT}">` +
    `<defs>` +
    `<pattern id="wm" width="${PATTERN_WIDTH}" height="${PATTERN_HEIGHT}" ` +
    `patternUnits="userSpaceOnUse" patternTransform="rotate(-30)">` +
    `<text x="10" y="50" font-size="${FONT_SIZE}" font-family="sans-serif" ` +
    `fill="${fillColor}" fill-opacity="${FILL_OPACITY}">${safe}</text>` +
    `</pattern>` +
    `</defs>` +
    `<rect width="100%" height="100%" fill="url(#wm)"/>` +
    `</svg>`;
  return `url("data:image/svg+xml;utf8,${encodeURIComponent(svg)}")`;
};

const resolveWatermarkText = (
  userNo: string | undefined | null,
  userCode: string | undefined | null,
): string | null => {
  if (typeof userNo === 'string' && userNo.length > 0) return userNo;
  if (typeof userCode === 'string' && userCode.length > 0) return userCode.slice(0, 8);
  return null;
};

const applyCanonicalStyle = (el: HTMLElement, backgroundImage: string): void => {
  for (const [key, value] of Object.entries(CANONICAL_STYLE)) {
    // `style[key] = value` correctly handles camelCase keys at runtime.
    (el.style as unknown as Record<string, string>)[key] = value;
  }
  el.style.backgroundImage = backgroundImage;
  el.style.backgroundRepeat = 'repeat';
};

const WatermarkOverlay = () => {
  const { user } = useAuth();
  const isDarkMode = useThemeStore((s) => s.isDarkMode);

  const text = resolveWatermarkText(user?.userNo, user?.userCode);
  // Re-mount counter — bumped when the observer detects the node was
  // removed from the DOM, forcing React to attach a fresh element. Style
  // mutations are restored imperatively without going through this.
  const [restoreNonce, setRestoreNonce] = useState(0);
  const overlayRef = useRef<HTMLDivElement | null>(null);

  const fillColor = isDarkMode ? '#ffffff' : '#000000';
  const backgroundImage = useMemo(() => {
    if (!text) return '';
    return buildPatternUrl(text, fillColor);
  }, [text, fillColor]);

  useEffect(() => {
    if (!text) return;
    const overlay = overlayRef.current;
    if (!overlay) return;

    // Re-assert canonical styles on initial mount (covers the case where
    // React's reconciler dropped one of the inline props, e.g. due to
    // a future refactor mixing className + style).
    applyCanonicalStyle(overlay, backgroundImage);

    let scheduled = false;
    const restore = () => {
      scheduled = false;
      const node = overlayRef.current;
      if (!node) return;
      applyCanonicalStyle(node, backgroundImage);
    };

    const attrObserver = new MutationObserver((mutations) => {
      for (const m of mutations) {
        if (m.type !== 'attributes') continue;
        // Coalesce multiple attribute changes in one tick into a single
        // restore — otherwise a `style.cssText = ''` triggers many.
        if (!scheduled) {
          scheduled = true;
          queueMicrotask(restore);
        }
        break;
      }
    });
    attrObserver.observe(overlay, {
      attributes: true,
      attributeFilter: ['style', 'class', 'hidden'],
    });

    // Watch the parent for removal of our node. If something detaches
    // us, bump the nonce so React re-creates the element on the next
    // render (our ref re-attaches and the attribute observer is set up
    // again by this same effect re-running).
    const parent = overlay.parentNode;
    let removalObserver: MutationObserver | null = null;
    if (parent) {
      removalObserver = new MutationObserver((mutations) => {
        for (const m of mutations) {
          for (const removed of Array.from(m.removedNodes)) {
            if (removed === overlay) {
              setRestoreNonce((n) => n + 1);
              return;
            }
          }
        }
      });
      removalObserver.observe(parent, { childList: true });
    }

    return () => {
      attrObserver.disconnect();
      removalObserver?.disconnect();
    };
    // `restoreNonce` is included so a re-mount tears down the previous
    // observers and rebinds to the fresh node.
  }, [text, backgroundImage, restoreNonce]);

  if (!text) return null;

  return (
    <div
      key={restoreNonce}
      ref={overlayRef}
      data-testid='watermark-overlay'
      aria-hidden='true'
      style={{
        position: 'absolute',
        inset: 0,
        pointerEvents: 'none',
        userSelect: 'none',
        zIndex: 15,
        display: 'block',
        visibility: 'visible',
        opacity: 1,
        transform: 'none',
        backgroundImage,
        backgroundRepeat: 'repeat',
      }}
    />
  );
};

export default WatermarkOverlay;
