/**
 * SecrecyBadge — business badge for the 4-tier secrecy classification used
 * by the enterprise library.
 *
 * Spec contracts:
 *
 * - Business enum  : `apps/readest-admin/src/libs/business.ts` `SECRECY_LEVELS`
 * - Glossary       : `.trellis/spec/readest-admin/business-glossary.md`
 * - Visual chrome  : `.trellis/spec/readest-admin/frontend/tables.md` §8.8
 *                    (reused from StatusTag — 24px / 4px / 14px / px-2)
 * - Color palette  : SGTP §3.1 functional colors, severity-ladder mapping
 *
 * Why a separate component (not a StatusTag variant) — StatusTag's five
 * variants are reserved for **transient process state** (waiting / processing
 * / success / error / cancelled). Secrecy is a **long-lived classification**
 * along a different semantic axis. Reusing the same component would make
 * the "success" StatusTag mean both "job finished" and "lowest secrecy",
 * which is ambiguous. Two components, same chrome, different palettes —
 * that's the SGTP-compliant way to keep both axes legible.
 *
 * Mapping locked in `business-glossary.md` §1 (see that file for the
 * label text); each level maps to a SGTP §3.1 functional-color pair:
 *
 * - level 0 → bg #E9F6F0 / text #47B881 (success palette — lowest severity)
 * - level 1 → bg #EDEFF4 / text #999999 (default palette — neutral)
 * - level 2 → bg #FFF9EC / text #FFAD0D (warning palette — elevated)
 * - level 3 → bg #FFF0E5 / text #F64C4C (error palette — highest severity)
 */
import { getSecrecyLabel, type SecrecyLevel } from '../libs/business';

export interface SecrecyBadgeProps {
  level: SecrecyLevel;
  className?: string;
}

// Same chrome as `<StatusTag />` — SGTP §8.8.
const baseClasses = [
  'inline-flex items-center',
  'h-6',
  'rounded-sm',
  'px-2',
  'text-body-sm',
  'font-medium',
].join(' ');

// Severity-ladder palette — see business-glossary.md §1 "Visual mapping".
const levelClasses: Record<SecrecyLevel, string> = {
  0: 'bg-[#E9F6F0] text-[#47B881]',
  1: 'bg-[#EDEFF4] text-[#999999]',
  2: 'bg-[#FFF9EC] text-[#FFAD0D]',
  3: 'bg-[#FFF0E5] text-[#F64C4C]',
};

export default function SecrecyBadge({ level, className }: SecrecyBadgeProps) {
  // Defensive: callers should pass a typed `SecrecyLevel`, but legacy data may
  // arrive with an out-of-range int. Fall back to level 1 chrome (neutral) so
  // we never crash the page on render.
  const safeClasses = levelClasses[level] ?? levelClasses[1];
  const composed = [baseClasses, safeClasses, className].filter(Boolean).join(' ');
  return <span className={composed}>{getSecrecyLabel(level)}</span>;
}
