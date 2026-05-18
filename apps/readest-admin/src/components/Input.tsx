/**
 * SGTP §9.1 input atom — the second admin component after `<Button />`.
 *
 * Spec: `.trellis/spec/readest-admin/frontend/forms.md` §9.1.
 *
 * Only the medium size (32px tall, 6px radius, 14px text) is exposed for
 * P1-3's first business page (books list filter). Small / large sizes can
 * be added later when a real screen needs them — keep the API closed for
 * now so we don't drift the spec.
 *
 * 7-state palette mapping (SGTP §9.1):
 *
 * - default       → border `#E1E1EA`, fill `#FFFFFF`, placeholder `#A0AEC0`
 * - hover         → border `#FFC28C` (via `hover:border-[#FFC28C]`)
 * - focus / typing→ border `#FF9233` + box-shadow `0 0 0 3px #FFF1E5`
 * - error         → border `#F64C4C`, error message `#F64C4C` @ 12px
 * - disabled      → fill `#F1F2F4`, text `#6E7C91`
 * - completed     → border `#E1E1EA`, text `#353D50` (value present, not focused)
 *
 * The focus/typing ring is the **only** SGTP-sanctioned `box-shadow` on a
 * non-button surface. We encode it as a Tailwind arbitrary value so it can
 * never leak into the button atom (SGTP §7.5 forbids button shadows).
 */
import type { ChangeEvent, InputHTMLAttributes, ReactNode } from 'react';

export interface InputProps extends Omit<
  InputHTMLAttributes<HTMLInputElement>,
  'size' | 'onChange' | 'value' | 'prefix'
> {
  value: string;
  onChange: (event: ChangeEvent<HTMLInputElement>) => void;
  /** When set, renders an error message below the input and applies error styling. */
  error?: string;
  /** Wrapper className — applied to the outer `<div>` so layouts can size the field. */
  wrapperClassName?: string;
  /** Prefix slot (e.g. search icon). Reserved for follow-up tasks; passes through layout. */
  prefixSlot?: ReactNode;
}

const baseClasses = [
  'block w-full',
  // SGTP §9.1 medium: 32px tall, 6px radius, 1px border, 14px text.
  'h-8',
  'rounded-md',
  'border',
  'px-2',
  'text-body-sm',
  'text-text-primary',
  // SGTP §9.1 — placeholder colour `#A0AEC0` (token alias `text-tip`).
  'placeholder:text-text-tip',
  'bg-surface',
  // Transition only on color tokens so the focus ring still snaps in.
  'transition-colors',
  'outline-none',
  'disabled:cursor-not-allowed',
].join(' ');

// Default + hover + focus + typing — SGTP §9.1.
//
// We rely on `focus:` for both focus and typing because in the browser they
// share visual chrome (border + ring). The "completed" state simply removes
// the focus ring, which CSS already handles for us.
const stateDefault = [
  'border-border',
  'hover:border-[#FFC28C]',
  'focus:border-primary',
  // SGTP §9.1 box-shadow: `0 0 0 3px #FFF1E5` on focus / typing.
  'focus:shadow-[0_0_0_3px_#FFF1E5]',
].join(' ');

// Error state — SGTP §9.1. SGTP does not define a focus-ring hex for the error
// state; we deliberately omit the focus ring so we do not invent a token
// (SGTP §4 "no guessing on undefined items"). The red border alone is the
// SGTP-prescribed error affordance.
const stateError = ['border-error', 'focus:border-error'].join(' ');

// Disabled state — SGTP §9.1: fill `#F1F2F4`, text `#6E7C91`, default border.
const stateDisabled = ['bg-[#F1F2F4]', 'text-[#6E7C91]', 'border-border'].join(' ');

export default function Input({
  value,
  onChange,
  error,
  disabled,
  className,
  wrapperClassName,
  prefixSlot,
  ...rest
}: InputProps) {
  const stateClasses = disabled ? stateDisabled : error ? stateError : stateDefault;
  const composed = [baseClasses, stateClasses, className].filter(Boolean).join(' ');

  return (
    <div className={['w-full', wrapperClassName].filter(Boolean).join(' ')}>
      <div className='relative'>
        {prefixSlot ? (
          <span className='text-text-tip pointer-events-none absolute inset-y-0 left-0 flex items-center pl-2'>
            {prefixSlot}
          </span>
        ) : null}
        <input
          type='text'
          value={value}
          onChange={onChange}
          disabled={disabled}
          className={composed}
          aria-invalid={error ? 'true' : undefined}
          {...rest}
        />
      </div>
      {error ? <p className='text-error text-caption mt-1'>{error}</p> : null}
    </div>
  );
}
