/**
 * SGTP-spec button — the first atomic component in `apps/readest-admin`.
 *
 * Spec: `.trellis/spec/readest-admin/frontend/buttons-icons.md` (SGTP §7).
 *
 * Supported variants (this initial scaffold; more added under P1-3 as real
 * admin screens are built):
 *
 * - `primary`   — filled main button (#FF9233 default, hover / active / disabled
 *                 from SGTP §7.4 filled-primary palette)
 * - `secondary` — outlined secondary button (#E1E1EA border, white fill,
 *                 #353D50 text, plus the §7.4 outlined-secondary states)
 *
 * Only **medium** size (32px tall, 6px radius, 16px horizontal padding) is
 * exposed here — SGTP §7.2's other sizes can be added when the first screen
 * actually needs them. The component intentionally **never** emits a
 * `shadow` utility class; SGTP §7.5 forbids any box-shadow on buttons.
 */
import type { ButtonHTMLAttributes, ReactNode } from 'react';

export type ButtonVariant = 'primary' | 'secondary';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  children: ReactNode;
}

// Shared layout — SGTP §7.2 medium: 32px tall, 6px radius, 16px horizontal
// padding, min-width 56px, body-sm text.
const baseClasses = [
  'inline-flex items-center justify-center',
  'h-8',
  'rounded-md',
  'px-4',
  'min-w-14',
  'text-body-sm',
  'font-medium',
  'transition-colors',
  'disabled:cursor-not-allowed',
  // No `shadow-*` — SGTP §7.5.
].join(' ');

const variantClasses: Record<ButtonVariant, string> = {
  // Filled primary — SGTP §7.4 filled-primary.
  primary: [
    'bg-primary text-surface',
    'hover:bg-primary-hover',
    'active:bg-primary-active',
    'disabled:bg-primary-disabled',
  ].join(' '),
  // Outlined secondary — SGTP §7.4 outlined-secondary.
  secondary: [
    'border border-border bg-surface text-text-primary',
    'hover:bg-[#F9F9FB]',
    'active:bg-[#F2F3F7] active:border-border-dark',
    'disabled:bg-[#F1F2F4] disabled:text-text-disabled-light',
  ].join(' '),
};

export default function Button({ variant = 'primary', className, children, ...rest }: ButtonProps) {
  const composed = [baseClasses, variantClasses[variant], className].filter(Boolean).join(' ');
  return (
    <button type='button' className={composed} {...rest}>
      {children}
    </button>
  );
}
