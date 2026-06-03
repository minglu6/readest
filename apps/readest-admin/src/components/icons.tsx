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

/** Pencil — used by the card action menu to open the edit drawer. */
export function EditIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg aria-hidden='true' focusable='false' {...baseProps} {...props}>
      <title>编辑</title>
      <path d='M12 20h9' />
      <path d='M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4 12.5-12.5z' />
    </svg>
  );
}

/** Plus — used by the card action menu for the "加入书单" shortcut. */
export function PlusIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg aria-hidden='true' focusable='false' {...baseProps} {...props}>
      <title>加入</title>
      <path d='M12 5v14' />
      <path d='M5 12h14' />
    </svg>
  );
}

/** Horizontal ellipsis — opens the per-card action menu. */
export function MoreIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg aria-hidden='true' focusable='false' {...baseProps} {...props}>
      <title>更多操作</title>
      <circle cx='5' cy='12' r='1' />
      <circle cx='12' cy='12' r='1' />
      <circle cx='19' cy='12' r='1' />
    </svg>
  );
}
