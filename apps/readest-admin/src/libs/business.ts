/**
 * Admin business enum — single source of truth for all UI-facing business
 * terms in `apps/readest-admin`.
 *
 * Rationale: the same business concept (secrecy level, department, role,
 * category…) appears in the list page filter, the upload form, the detail
 * page badge, future audit-log filters, etc. If each call-site inlines the
 * Chinese label, the labels will inevitably drift. This file is the **only**
 * place those labels are defined.
 *
 * Companion spec: `.trellis/spec/readest-admin/business-glossary.md`
 *
 * Current contents (P1-3 first iteration):
 *
 * - `SECRECY_LEVELS` — 4-tier secrecy: 公开 / 一般 / 重要 / 核心
 *
 * Future iterations will add `DEPARTMENTS`, `USER_ROLES`, `BOOK_CATEGORIES`
 * here as the relevant features land. Never hardcode a Chinese label in a
 * component — import from this file (or extend it).
 */

/**
 * 4-tier secrecy classification used by the enterprise library:
 *
 * - `0` 公开 (public)    — visible to everyone with reading rights
 * - `1` 一般 (general)   — light access control, broad audience
 * - `2` 重要 (important) — limited audience, requires explicit grant
 * - `3` 核心 (core)      — highest confidentiality, smallest audience
 *
 * The `value` is the same integer stored in `book_metadata.secrecy_level`
 * (see `apps/readest-admin/src/db/schema.ts`). The `en` field is for log /
 * audit / API debugging only — UI surfaces use `label`.
 */
export const SECRECY_LEVELS = [
  { value: 0, label: '公开', en: 'public' },
  { value: 1, label: '一般', en: 'general' },
  { value: 2, label: '重要', en: 'important' },
  { value: 3, label: '核心', en: 'core' },
] as const;

export type SecrecyLevel = (typeof SECRECY_LEVELS)[number]['value'];

/**
 * Look up the Chinese label for a secrecy level. Falls back to `未知` for
 * runtime-only oddities (e.g. legacy data) so we never crash on render.
 */
export function getSecrecyLabel(level: number): string {
  return SECRECY_LEVELS.find((s) => s.value === level)?.label ?? '未知';
}
