/**
 * Inline SVG icons — minimal vocabulary for P1-3.
 *
 * Spec: `.trellis/spec/readest-admin/frontend/buttons-icons.md` §6.1.
 *
 * Why inline SVGs rather than an icon library — for the first business page
 * we only need two table-action icons (download / detail). Pulling in a
 * library would inflate the bundle for two glyphs. As soon as the menu /
 * upload / delete flows land we can refactor onto a real icon set.
 *
 * Drawing rules followed:
 * - 24x24 viewBox (table action icon size per §6.2)
 * - 2px stroke (close to spec 3px on the 48-grid; renders cleanly at 24px)
 * - currentColor stroke so the parent's text color drives the icon
 * - No fill — line style only, per §6.1
 */
import type { SVGProps } from 'react';

const baseProps = {
  width: 24,
  height: 24,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 2,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
};

/** Download arrow — used by the table action column to start a file download. */
export function DownloadIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg aria-hidden='true' focusable='false' {...baseProps} {...props}>
      <title>下载</title>
      <path d='M12 4v12' />
      <path d='M7 11l5 5 5-5' />
      <path d='M5 20h14' />
    </svg>
  );
}

/** "Detail" eye — used by the table action column to navigate to the detail page. */
export function DetailIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg aria-hidden='true' focusable='false' {...baseProps} {...props}>
      <title>详情</title>
      <path d='M2 12s3-7 10-7 10 7 10 7-3 7-10 7S2 12 2 12z' />
      <circle cx='12' cy='12' r='3' />
    </svg>
  );
}
