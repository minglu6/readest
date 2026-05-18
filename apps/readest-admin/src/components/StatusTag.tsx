/**
 * SGTP §8.8 status tag — used for transient process state (waiting,
 * processing, success, error, cancelled).
 *
 * Spec: `.trellis/spec/readest-admin/frontend/tables.md` §8.8.
 *
 * Shared chrome across all five variants:
 *
 * - height: 24px (`h-6`)
 * - radius: 4px (`rounded-sm`)
 * - font  : 14px (`text-body-sm`)
 * - horizontal padding: 8px (`px-1` — Tailwind default scale uses `1==4px`,
 *   so `px-1` here resolves to `padding-inline: 4px` from the *spacing* scale
 *   — that's not what we want. SGTP requires 8px, so we use `px-2` instead,
 *   where Tailwind's default `2==8px`. Note: the admin tailwind.config.ts
 *   only extends the spacing scale with named aliases (`page-x`, `card` etc.)
 *   without overriding the default integers, so the default `px-2 = 8px`
 *   still applies.)
 *
 * Each variant maps to a SGTP-defined bg + text color pair. **NOT** used for
 * the books-list secrecy column — that's `<SecrecyBadge />`, which has its
 * own semantic palette so we never collide "secrecy" with "process state".
 */
import type { ReactNode } from 'react';

export type StatusTagVariant = 'waiting' | 'processing' | 'success' | 'error' | 'cancelled';

export interface StatusTagProps {
  variant: StatusTagVariant;
  children: ReactNode;
  className?: string;
}

// SGTP §8.8 — shared visual chrome.
const baseClasses = [
  'inline-flex items-center',
  'h-6',
  'rounded-sm',
  'px-2',
  'text-body-sm',
  'font-medium',
].join(' ');

// SGTP §8.8 — variant color pairs. Hex literals match the spec verbatim. We
// keep them as arbitrary values because the spec deliberately uses different
// blues / yellows / greens than the `success` / `warning` / `processing`
// brand tokens — those tokens are the **functional** palette (SGTP §3.1
// functional colors), which is darker than the table tag palette by design.
const variantClasses: Record<StatusTagVariant, string> = {
  waiting: 'bg-[#FFF9EC] text-[#FFAD0D]',
  processing: 'bg-[#ECF4FE] text-[#2F80EB]',
  success: 'bg-[#E9F6F0] text-[#47B881]',
  error: 'bg-[#FFF0E5] text-[#F64C4C]',
  cancelled: 'bg-[#EDEFF4] text-[#999999]',
};

export default function StatusTag({ variant, children, className }: StatusTagProps) {
  const composed = [baseClasses, variantClasses[variant], className].filter(Boolean).join(' ');
  return <span className={composed}>{children}</span>;
}
