'use client';
/**
 * `<Drawer />` — right-side slide-in panel used for create / edit forms.
 *
 * Spec: page-patterns.md §10.1 maps sub-table edit to a right-side drawer;
 * §11.12 says drawer forms use single-column layout. The drawer itself is
 * not visually defined elsewhere in the SGTP spec, so we fall back to the
 * closest-semantic surface (a `surface` card with the SGTP card padding +
 * border tokens) per ai-generation.md §4.
 *
 * Behavior:
 *
 * - Backdrop click + ESC + the close button all dismiss.
 * - On open we lock body scroll so the drawer slide doesn't accidentally
 *   scroll the underlying page.
 * - Header / body / footer slots — header gets the title + close button;
 *   footer is sticky to the drawer bottom (page-patterns.md §11.16 bottom
 *   action bar pattern).
 * - Width defaults to 480px (PRD: single-column form fits comfortably).
 *
 * Out of scope (until a real animation lib lands): slide / fade transitions.
 * The drawer simply appears — SGTP doesn't define the animation curve.
 */
import { useEffect, type ReactNode } from 'react';

export interface DrawerProps {
  open: boolean;
  title: ReactNode;
  onClose: () => void;
  children: ReactNode;
  /** Sticky footer slot — typically holds cancel + submit buttons. */
  footer?: ReactNode;
  /** Override the panel width. Defaults to `480px`. */
  width?: number;
}

export default function Drawer({
  open,
  title,
  onClose,
  children,
  footer,
  width = 480,
}: DrawerProps) {
  // ESC dismiss + body scroll lock — only while open.
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    document.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      document.removeEventListener('keydown', onKey);
    };
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className='fixed inset-0 z-30'
      role='dialog'
      aria-modal='true'
      aria-label={typeof title === 'string' ? title : undefined}
    >
      {/* Backdrop — semi-transparent dark veil. SGTP doesn't lock a color for
          the backdrop; we use a neutral 40% black so the underlying admin
          chrome stays visible (Antd default semantic per fallback §4). */}
      <button
        type='button'
        aria-label='关闭'
        onClick={onClose}
        className='absolute inset-0 cursor-default bg-black/40'
      />
      {/* Panel — right-anchored, fixed width, full-height column. */}
      <aside
        className='bg-surface absolute right-0 top-0 flex h-full flex-col shadow-[0px_5px_8px_0px_rgba(0,0,0,0.05),0px_8px_20px_0px_rgba(0,0,0,0.1)]'
        style={{ width }}
      >
        <header className='border-border-light px-card flex h-14 items-center justify-between border-b'>
          <h2 className='text-heading-4 text-text-primary'>{title}</h2>
          <button
            type='button'
            onClick={onClose}
            aria-label='关闭抽屉'
            className='hover:text-text-primary hover:bg-table-head-background inline-flex h-8 w-8 items-center justify-center rounded-md text-[#61666B]'
          >
            <svg
              width='20'
              height='20'
              viewBox='0 0 24 24'
              fill='none'
              stroke='currentColor'
              strokeWidth='2'
              strokeLinecap='round'
              strokeLinejoin='round'
              aria-hidden='true'
            >
              <path d='M6 6l12 12' />
              <path d='M18 6L6 18' />
            </svg>
          </button>
        </header>
        {/* Body fills the remaining height + scrolls. Card padding per §5. */}
        <div className='p-card flex-1 overflow-y-auto'>{children}</div>
        {footer ? (
          <div className='border-border-light px-card flex items-center justify-end gap-2 border-t py-3'>
            {footer}
          </div>
        ) : null}
      </aside>
    </div>
  );
}
