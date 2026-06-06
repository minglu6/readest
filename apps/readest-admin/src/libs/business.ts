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
 * Current contents (P1-3a):
 *
 * - `SECRECY_LEVELS`  — 4-tier secrecy: 公开 / 一般 / 重要 / 核心
 * - `DEPARTMENTS`     — Mock department roster used by BookFormDrawer's
 *                       multi-select; `'*'` row = company-wide
 * - `BOOK_CATEGORIES` — Coarse content classification (刊物 / 读物 / 报告)
 *
 * Future iterations will add `USER_ROLES` here when SSO lands. Never hardcode
 * a Chinese label in a component — import from this file (or extend it).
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

/**
 * Department roster — sourced from the company's enterprise directory.
 *
 * P1-3a uses the same three department codes that the mock-auth `MOCK_USERS`
 * map exposes (HR, ENG) plus a few likely company units so the BookFormDrawer
 * can present a deterministic multi-select. The wildcard `'*'` row indicates
 * "company-wide" — the `book_metadata.departments` column stores it verbatim.
 *
 * Companion spec section: `business-glossary.md` §2.
 */
export const DEPARTMENTS = [
  { value: '*', label: '全公司' },
  { value: 'HR', label: '人力资源' },
  { value: 'ENG', label: '工程部' },
  { value: 'PM', label: '项目管理' },
  { value: 'FIN', label: '财务部' },
  { value: 'LEGAL', label: '法务部' },
] as const;

export type DepartmentValue = (typeof DEPARTMENTS)[number]['value'];

/** Look up the Chinese label for a department code; falls back to the raw code. */
export function getDepartmentLabel(value: string): string {
  return DEPARTMENTS.find((d) => d.value === value)?.label ?? value;
}

/**
 * Book categories — coarse-grained content classification used by the upload
 * form. Mirrors the three buckets called out in `schema.ts` comment ("刊物 /
 * 读物 / 报告") plus a fallback "其他".
 *
 * Companion spec section: `business-glossary.md` §4.
 */
export const BOOK_CATEGORIES = [
  { value: '刊物', label: '刊物' },
  { value: '读物', label: '读物' },
  { value: '报告', label: '报告' },
  { value: '其他', label: '其他' },
] as const;

export type BookCategoryValue = (typeof BOOK_CATEGORIES)[number]['value'];

/** Look up the Chinese label for a book category; falls back to the raw value. */
export function getBookCategoryLabel(value: string): string {
  return BOOK_CATEGORIES.find((c) => c.value === value)?.label ?? value;
}

/**
 * Collection (书单 / 合集) UI labels — Epic B. Collections are a many-to-many
 * overlay on books, orthogonal to category + departments. As with every other
 * Chinese label in the admin app, these live here so the list page sidebar,
 * the create/edit drawers and the detail page chips never drift.
 *
 * Companion spec section: `business-glossary.md`.
 */
export const COLLECTION_LABELS = {
  /** Domain noun — "书单" (a curated reading list). */
  collection: '书单',
  /** Sidebar / drawer header for the create action. */
  newCollection: '新建书单',
  editCollection: '编辑书单',
  deleteCollection: '删除书单',
  /** `isFeatured` toggle label — featured collections feed user-app 推荐. */
  featured: '精选',
  /** Sidebar entry: show every book regardless of collection. */
  allBooks: '全部',
  /** Sidebar entry: books that belong to no collection. */
  ungrouped: '未分组',
  /** Bulk row action: add the selected books to a collection. */
  addToCollection: '加入书单',
  /** Bulk row action: remove the selected books from the current collection. */
  removeFromCollection: '移出书单',
  /** Form field label on the book create/edit drawer — multi-select. */
  bookCollections: '所属书单',
  /** Empty-state hint when no collections exist yet. */
  noCollections: '暂无书单',
  /** Count suffix, e.g. "12 本". */
  bookCountUnit: '本',
  /**
   * Role-mode hint shown to a CURATOR on the books page. They can run the
   * curation surface (书单/精选/成员) but the catalog write actions (上传/编辑书) are
   * SUPER_ADMIN-only, so we surface that scope up-front instead of letting them
   * hunt for a hidden button.
   */
  curatorModeHint: '策展模式：可管理书单与精选，书目录入需管理员',
} as const;

/**
 * Cover-backfill UI labels (A2 follow-up). The books list page exposes a batch
 * action that re-extracts real covers for books missing one (existing books
 * uploaded before client cover extraction landed). As with every other Chinese
 * label in the admin app, these live here so the button + progress text never
 * drift across components.
 */
export const COVER_LABELS = {
  /** Batch action button — generate covers for books that have none. */
  generateCovers: '生成封面',
  /** Button label while a batch is running. */
  generating: '生成中…',
  /** Progress text, e.g. "正在生成封面 2/5". */
  progressPrefix: '正在生成封面',
  /**
   * Lightweight banner prefix for the automatic background cover backfill that
   * runs on page mount (no more manual button). Rendered as
   * "封面生成中 x/N…". The manual `generateCovers` label is kept only for the
   * result-summary copy below.
   */
  autoBackfilling: '封面生成中',
  /** Toast / status: no covers left to generate. */
  allCovered: '所有书目均已有封面',
  /** Result summary suffix counts. */
  succeeded: '成功',
  failed: '失败',
  skipped: '跳过',
  /**
   * Reason hint appended to the summary when at least one book was skipped
   * because extraction timed out or the file exceeded the size ceiling — so the
   * operator understands oversized/scanned files were left without a cover.
   */
  skippedHint: '（含超时或文件过大已跳过）',
  /**
   * Manual cover upload (fallback for books whose embedded cover can't be
   * auto-extracted — e.g. an EPUB with no cover declaration, or a format we
   * don't parse). The operator picks an image; it's stored + propagated exactly
   * like an auto-extracted cover. `upload` is shown when the book has no cover
   * yet, `replace` when overwriting an existing one.
   */
  uploadCover: '上传封面',
  replaceCover: '替换封面',
  /** Button label while the chosen image is uploading. */
  uploadingCover: '上传中…',
  /** Success / failure status lines for the manual upload. */
  coverUploaded: '封面已更新',
  coverUploadFailed: '封面上传失败',
  /** Client-side guard when the chosen file isn't an accepted image type. */
  coverInvalidType: '请选择 JPG / PNG / WebP 图片',
} as const;

/** Accepted MIME types for a manually-uploaded cover image. */
export const COVER_UPLOAD_ACCEPT = ['image/jpeg', 'image/png', 'image/webp'] as const;

/**
 * Upload-flow status labels for the create drawer + its parent banner.
 *
 * Why these live here: the upload create flow no longer blocks on client-side
 * cover extraction (a 12MB scanned PDF used to hang pdfjs and freeze the submit
 * button at "正在生成封面…" with no success/failure signal). The book now
 * uploads immediately and the cover is backfilled in the background. That split
 * needs explicit "上传成功" / "封面生成中…" copy, and — like every other Chinese
 * label in the admin app — it must live in one place so the drawer and the
 * list-page banner never drift.
 */
export const UPLOAD_LABELS = {
  /** Success toast/banner after the book row is committed (cover may still be pending). */
  uploadSucceeded: '上传成功',
  /** Non-blocking indicator while the cover is extracted + attached in the background. */
  coverPending: '封面生成中…',
} as const;
