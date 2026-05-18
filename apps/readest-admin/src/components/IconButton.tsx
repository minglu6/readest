/**
 * SGTP §6 / §8 icon button — used in table action columns.
 *
 * Spec:
 *
 * - Visual chrome: `.trellis/spec/readest-admin/frontend/buttons-icons.md` §6
 *   - Table action icons render at 24x24 inside a 32x32 hover/selected
 *     backdrop with radius 6px and `#FFF1E5` background.
 *   - Default icon color `#61666B`, hover `#FF7900`, disabled `#C4CBD4`.
 * - Tooltip rules: native `title` attribute is enough (SGTP only requires the
 *   semantic; we don't ship a custom tooltip component for P1-3).
 *
 * Two modes:
 *
 * - `as='button'` (default) — emits a real `<button>` and forwards `onClick`.
 * - `as='a'` — emits an `<a>` with `href`. Used for actions that must be a
 *   real navigation (e.g. file download anchor returning a 302). Disabled
 *   anchors render without an `href` + `aria-disabled='true'` so screen
 *   readers and keyboard navigation skip them. This avoids the SPA-hijack
 *   problem where an `onClick`-based anchor would lose the streaming
 *   download.
 */
import type { MouseEventHandler, ReactNode } from 'react';

interface BaseProps {
  icon: ReactNode;
  /** Tooltip text — used as native `title` per SGTP §6.4. */
  tooltip: string;
  /** Visual selected state — applies the SGTP selected backdrop. */
  selected?: boolean;
  disabled?: boolean;
  className?: string;
}

interface ButtonModeProps extends BaseProps {
  as?: 'button';
  onClick?: MouseEventHandler<HTMLButtonElement>;
  href?: never;
}

interface AnchorModeProps extends BaseProps {
  as: 'a';
  href: string;
  onClick?: MouseEventHandler<HTMLAnchorElement>;
}

export type IconButtonProps = ButtonModeProps | AnchorModeProps;

// SGTP §6.4 — 32x32 backdrop, 6px radius, `#FFF1E5` hover/selected fill,
// `#61666B` default icon color, `#FF7900` hover icon color, `#C4CBD4`
// disabled icon color. SGTP §6.4 explicitly says "default state has NO
// backdrop"; we get that for free because `bg-transparent` is the base.
const baseClasses = [
  'inline-flex items-center justify-center',
  'w-8 h-8',
  'rounded-md',
  'bg-transparent',
  'text-[#61666B]',
  'transition-colors',
  'hover:bg-[#FFF1E5] hover:text-[#FF7900]',
  'aria-disabled:cursor-not-allowed',
  'disabled:cursor-not-allowed disabled:text-text-disabled-light disabled:hover:bg-transparent',
].join(' ');

// SGTP §6.3 — selected uses the brand primary `#FF9233` with the same backdrop.
const selectedClasses = 'bg-[#FFF1E5] text-primary';

export default function IconButton(props: IconButtonProps) {
  const { icon, tooltip, selected, disabled, className } = props;
  const composed = [baseClasses, selected ? selectedClasses : '', className]
    .filter(Boolean)
    .join(' ');

  if (props.as === 'a') {
    // Disabled anchor: drop `href` (so the browser does not navigate) and
    // mark `aria-disabled='true'`. We keep the visual chrome so the action
    // column does not jump around.
    const { href, onClick } = props;
    return (
      <a
        href={disabled ? undefined : href}
        onClick={disabled ? undefined : onClick}
        title={tooltip}
        aria-label={tooltip}
        aria-disabled={disabled ? 'true' : undefined}
        className={composed}
      >
        {icon}
      </a>
    );
  }

  const { onClick } = props;
  return (
    <button
      type='button'
      onClick={onClick}
      disabled={disabled}
      title={tooltip}
      aria-label={tooltip}
      className={composed}
    >
      {icon}
    </button>
  );
}
