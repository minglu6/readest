'use client';
/**
 * `<BookFormDrawer />` — dual-mode (create / edit) book form.
 *
 * Hosted inside a right-side `<Drawer />` per SGTP §10.1 + §11.12:
 *
 * - `create` mode: file picker (required) + full metadata fields.
 * - `edit` mode: no file picker, prefilled metadata, hash/format/fileSize
 *   shown as read-only.
 *
 * Same component for both modes — eliminates the copy-paste risk called out
 * in `code-reuse-thinking-guide.md`. The single-column layout matches
 * page-patterns.md §11.12 ("drawer forms use single-column layout").
 *
 * Submit:
 *
 * - Create → `POST /api/admin/books` (multipart).
 * - Edit → `PUT /api/admin/books/:id` (JSON).
 *
 * Both call the parent's `onSuccess` on a 2xx so the parent can refresh.
 *
 * SGTP compliance:
 *
 * - Reuses `<Input />` for text fields (§9.1).
 * - Falls back to `<Input />` visuals for select / file inputs because
 *   SGTP doesn't ship a `<Select />` atom in this iteration; the fallback
 *   rule (§4) says: closest-semantic, conservative visuals. We use a native
 *   `<select>` styled with the same border / radius / focus ring as Input.
 * - All Chinese labels (department / category / secrecy) come from
 *   `libs/business.ts`. Grep for those constants in the repo and you'll
 *   only find them inside that file.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import Button from './Button';
import Drawer from './Drawer';
import Input from './Input';
import {
  BOOK_CATEGORIES,
  COLLECTION_LABELS,
  SECRECY_LEVELS,
  type SecrecyLevel,
} from '../libs/business';
import { COVER_EXTRACT_TIMEOUT, extractCoverWithTimeout } from '../libs/coverExtract';

export interface BookFormValues {
  title: string;
  author: string;
  category: string; // '' = unset
  /**
   * Allowed-department list persisted to `book_metadata.departments`.
   *
   * The per-department picker was removed from the form — the company no longer
   * gates user-app visibility by department. The field is retained so the
   * sync/visibility chain (`expandDepartments`, `bookVisibleToUser`) keeps
   * working and existing book values round-trip on edit. The build helpers
   * coerce an empty list to `['*']` (= 全公司/company-wide) so every uploaded or
   * edited book stays visible to all users; visibility is now controlled solely
   * by 密级 (secrecyLevel).
   */
  departments: string[];
  secrecyLevel: SecrecyLevel;
  description: string;
  /** Epic B — ids of the 书单 (collections) this book belongs to. */
  collectionIds: string[];
}

/**
 * Company-wide visibility marker stored verbatim in `book_metadata.departments`.
 * Both visibility paths treat it as "visible to everyone":
 *   - fan-out `expandDepartments(['*'], users)` → every user, and
 *   - `bookVisibleToUser` returns true on `allowedDepts.includes('*')`.
 * Since the department picker is gone, every create/edit defaults to this so a
 * book is never accidentally fanned out to nobody (an empty/null department set
 * makes `expandDepartments` return `[]`).
 */
const COMPANY_WIDE_DEPARTMENTS = ['*'] as const;

/** Minimal collection shape the drawer needs for its multi-select. */
export interface CollectionOption {
  id: string;
  name: string;
}

export type BookFormMode =
  | { kind: 'create' }
  | {
      kind: 'edit';
      bookId: string;
      readonly: {
        hash: string;
        format: string;
        fileSize: number;
      };
      initial: BookFormValues;
    };

export interface BookFormDrawerProps {
  open: boolean;
  mode: BookFormMode;
  onClose: () => void;
  /** Called after a 2xx submit so the parent can re-fetch data. */
  onSuccess: () => void;
  /**
   * Create flow only — called the moment the book row is committed (the initial
   * `POST /api/admin/books` returned 2xx), BEFORE the drawer closes. Lets the
   * parent surface an "上传成功" banner that outlives the drawer. `coverPending`
   * is `true` when a background cover-backfill was kicked off (so the parent can
   * show a non-blocking "封面生成中…" hint until `onCoverSettled` fires).
   */
  onUploaded?: (info: { coverPending: boolean; ocrEnqueued?: boolean }) => void;
  /**
   * Create flow only — called when the background cover backfill settles
   * (cover stored, or skipped on timeout / parse failure). The parent uses it to
   * refresh the list (so a freshly-attached cover shows up) and clear the
   * "封面生成中…" hint. Always fires exactly once per upload that started one.
   */
  onCoverSettled?: () => void;
  /**
   * Epic B — available 书单 (collections) for the "所属书单" multi-select.
   * Defaults to an empty list so the control simply renders no options when
   * the parent hasn't loaded collections yet.
   */
  collections?: CollectionOption[];
  /**
   * Epic B — create mode only. Pre-checks these 书单 when the drawer opens so a
   * book uploaded while standing in a collection's filter view lands in that
   * collection by default (it remains a multi-select — the user can change it).
   * Re-seeds on every re-open (not just first mount). Ignored in edit mode,
   * which seeds from `mode.initial.collectionIds`.
   */
  defaultCollectionIds?: string[];
}

const EMPTY: BookFormValues = {
  title: '',
  author: '',
  category: '',
  // Default to company-wide so a freshly-created book is visible to everyone
  // (the department picker is gone). The build helpers also enforce this.
  departments: [...COMPANY_WIDE_DEPARTMENTS],
  secrecyLevel: 0,
  description: '',
  collectionIds: [],
};

/**
 * Build the multipart body for create mode.
 *
 * Deliberately carries **no cover** — the book uploads first (fast, never
 * blocked on pdfjs), and the cover is backfilled afterwards by
 * `attachCoverInBackground` via `POST /api/admin/books/:id/cover`. This is the
 * fix for the "卡在『正在生成封面…』" hang on large scanned PDFs: client-side cover
 * extraction can be slow/hang, so it must never gate the upload.
 */
function buildCreateBody(values: BookFormValues, file: File): FormData {
  const fd = new FormData();
  fd.set('file', file);
  if (values.title.trim().length > 0) fd.set('title', values.title.trim());
  if (values.author.trim().length > 0) fd.set('author', values.author.trim());
  if (values.category.trim().length > 0) fd.set('category', values.category.trim());
  // Department picker removed: always send company-wide ('*') when no explicit
  // departments are set, so the book is fanned out to every user. An empty
  // departments field would make `expandDepartments` return [] (visible to no
  // one) — the exact regression we must avoid.
  const departments = values.departments.length > 0 ? values.departments : ['*'];
  fd.set('departments', departments.join(','));
  fd.set('secrecy_level', String(values.secrecyLevel));
  if (values.description.trim().length > 0) fd.set('description', values.description.trim());
  // Epic B — selected 书单 ids, comma-separated. Omit when none selected.
  if (values.collectionIds.length > 0) fd.set('collection_ids', values.collectionIds.join(','));
  return fd;
}

/**
 * Pick a cover-file extension from a Blob's mime type. Mirrors the server's
 * `detectCoverExt`, restricted to the formats our client extractor produces.
 */
function coverExtFromBlob(cover: Blob): string {
  return cover.type === 'image/png' ? 'png' : cover.type === 'image/webp' ? 'webp' : 'jpg';
}

/**
 * Fire-and-forget cover backfill, run AFTER the book row is committed.
 *
 * Extracts a cover client-side with a hard timeout (so a giant scanned PDF that
 * pdfjs can't render in bounded time can't hang anything — the book is already
 * uploaded), then POSTs the blob to `POST /api/admin/books/:id/cover` (which
 * accepts a client-extracted `cover` field for every format, PDF included).
 *
 * Never throws and never blocks the caller: a timeout, a null extraction, or a
 * failed POST all just mean the book stays cover-less (the operator can later
 * use the list page's "生成封面" batch action). `onSettled` always runs once at
 * the end so the parent can refresh + clear its "封面生成中…" hint.
 */
async function attachCoverInBackground(
  bookId: string,
  file: File,
  onSettled: () => void,
): Promise<void> {
  try {
    const cover = await extractCoverWithTimeout(file);
    if (cover === COVER_EXTRACT_TIMEOUT || cover === null) return;
    const fd = new FormData();
    fd.set('cover', cover, `cover.${coverExtFromBlob(cover)}`);
    await fetch(`/api/admin/books/${bookId}/cover`, { method: 'POST', body: fd }).catch(
      () => undefined,
    );
  } catch {
    // Best-effort: any failure leaves the book without a cover, which is fine.
  } finally {
    onSettled();
  }
}

/** Build the JSON body for edit mode. */
function buildEditBody(values: BookFormValues): Record<string, unknown> {
  return {
    title: values.title.trim(),
    author: values.author.trim().length > 0 ? values.author.trim() : null,
    category: values.category.trim().length > 0 ? values.category.trim() : null,
    // Department picker removed: keep the book's existing departments when set,
    // otherwise fall back to company-wide ('*') so an edit can never strand a
    // book as visible-to-nobody. Visibility is governed by 密级 (secrecyLevel).
    departments: values.departments.length > 0 ? values.departments : ['*'],
    secrecyLevel: values.secrecyLevel,
    description: values.description.trim().length > 0 ? values.description.trim() : null,
    // Epic B — wholesale replace of 书单 membership (always sent so clearing
    // every collection persists). The route treats the key's presence as
    // "replace membership".
    collectionIds: values.collectionIds,
  };
}

export default function BookFormDrawer({
  open,
  mode,
  onClose,
  onSuccess,
  onUploaded,
  onCoverSettled,
  collections = [],
  defaultCollectionIds,
}: BookFormDrawerProps) {
  // Create mode seeds `collectionIds` from `defaultCollectionIds` (so a book
  // uploaded inside a collection filter lands there by default); edit mode
  // seeds from `mode.initial`. A stable scalar derived from the ids drives the
  // reset effect so re-opening the drawer in a different collection re-seeds.
  const defaultIdsKey = (defaultCollectionIds ?? []).join(',');
  const initial: BookFormValues =
    mode.kind === 'edit' ? mode.initial : { ...EMPTY, collectionIds: defaultCollectionIds ?? [] };
  const [values, setValues] = useState<BookFormValues>(initial);
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [titleError, setTitleError] = useState<string | null>(null);

  // Reset form values whenever the drawer re-opens with a different book.
  // Keying on `mode.kind + (mode.bookId|'create')` covers both "switch from
  // create to edit" and "edit a different book". `initial` is derived from
  // `mode` so we don't depend on it directly — read the latest snapshot
  // through a ref instead.
  const modeKey = mode.kind === 'edit' ? `edit:${mode.bookId}` : `create:${defaultIdsKey}`;
  const initialRef = useRef<BookFormValues>(initial);
  initialRef.current = initial;
  useEffect(() => {
    if (!open) return;
    // Touch `modeKey` so biome's dependency analyzer sees it's the trigger;
    // the variable itself is only meaningful as a re-run signal.
    void modeKey;
    setValues(initialRef.current);
    setFile(null);
    setError(null);
    setFileError(null);
    setTitleError(null);
  }, [open, modeKey]);

  const title = mode.kind === 'create' ? '上传书目' : '编辑书目';

  const handleSubmit = async () => {
    // Lightweight client-side validation matching SGTP §13.2 "required +
    // format + length + range" expectations. Title is always required in
    // edit (the server defaults from filename only in create mode).
    if (mode.kind === 'edit' && values.title.trim().length === 0) {
      setTitleError('请填写标题');
      return;
    }
    if (mode.kind === 'create' && !file) {
      setFileError('请选择要上传的文件');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      if (mode.kind === 'create' && file) {
        await handleCreateSubmit(file);
        return;
      }
      if (mode.kind === 'edit') {
        const res = await fetch(`/api/admin/books/${mode.bookId}`, {
          method: 'PUT',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(buildEditBody(values)),
        });
        if (!res.ok) {
          const body = (await res.json().catch(() => ({}))) as { message?: string };
          throw new Error(body.message ?? `提交失败：HTTP ${res.status}`);
        }
        setBusy(false);
        onSuccess();
        onClose();
        return;
      }
      throw new Error('Invalid form state');
    } catch (err) {
      // Explicit failure signal — never a silent "no success, no error" state.
      setError(err instanceof Error ? err.message : '提交失败');
      setBusy(false);
    }
  };

  /**
   * Create-mode submit. The book uploads FIRST (no cover in the body) so it
   * commits instantly even for a 12MB scanned PDF; we surface "上传成功" and close
   * the drawer the moment the row exists, then backfill the cover in the
   * background. This is the core fix for the "卡在『正在生成封面…』" hang — client-side
   * cover extraction (pdfjs) is slow/can-hang and must never gate the upload.
   *
   * Throws on a non-2xx upload so `handleSubmit`'s catch surfaces the error
   * inline and keeps the drawer open.
   */
  const handleCreateSubmit = async (uploadFile: File) => {
    const fd = buildCreateBody(values, uploadFile);
    // Probe scanned PDFs before upload so the server can hold sync + enqueue OCR.
    if (
      uploadFile.type === 'application/pdf' ||
      uploadFile.name.toLowerCase().endsWith('.pdf')
    ) {
      const { isScannedPdfFile } = await import('@/libs/scannedPdf');
      if (await isScannedPdfFile(uploadFile)) {
        fd.set('needs_ocr', '1');
      }
    }
    const res = await fetch('/api/admin/books', {
      method: 'POST',
      body: fd,
    });
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { message?: string };
      throw new Error(body.message ?? `提交失败：HTTP ${res.status}`);
    }
    const body = (await res.json().catch(() => ({}))) as {
      id?: unknown;
      ocrEnqueued?: unknown;
    };
    const bookId = typeof body.id === 'string' ? body.id : null;
    const ocrEnqueued = body.ocrEnqueued === true;

    // The row is committed — signal success + close before touching the cover.
    setBusy(false);
    onUploaded?.({ coverPending: bookId !== null, ocrEnqueued });
    onSuccess();
    onClose();

    if (bookId !== null) {
      // Fire-and-forget: do NOT await — the drawer is already closed and the
      // user is free to keep working while the cover is generated.
      void attachCoverInBackground(bookId, uploadFile, () => onCoverSettled?.());
    } else {
      // No id to attach a cover to — clear any pending hint the parent set.
      onCoverSettled?.();
    }
  };

  // Footer slot — cancel + submit.
  const footer = (
    <>
      <Button variant='secondary' onClick={onClose} disabled={busy}>
        取消
      </Button>
      <Button variant='primary' onClick={handleSubmit} disabled={busy}>
        {busy ? '提交中…' : mode.kind === 'create' ? '上传' : '保存'}
      </Button>
    </>
  );

  return (
    <Drawer open={open} title={title} onClose={onClose} footer={footer}>
      <form className='space-y-section' onSubmit={(e) => e.preventDefault()}>
        {/* File picker — create only. SGTP doesn't ship an Upload atom; the
            native file input is the most conservative fallback. */}
        {mode.kind === 'create' ? (
          <FormField label='文件' required error={fileError}>
            <input
              type='file'
              onChange={(e) => {
                const next = e.target.files?.[0] ?? null;
                setFile(next);
                if (next) setFileError(null);
              }}
              className='text-body-sm text-text-primary file:text-text-primary file:bg-table-head-background block w-full file:mr-2 file:rounded-md file:border-0 file:px-3 file:py-1'
            />
          </FormField>
        ) : null}

        {/* Read-only display for edit mode — keeps the drawer informative
            without inviting edits to immutable fields. */}
        {mode.kind === 'edit' ? (
          <ReadOnlyFields
            hash={mode.readonly.hash}
            format={mode.readonly.format}
            fileSize={mode.readonly.fileSize}
          />
        ) : null}

        <FormField label='标题' required={mode.kind === 'edit'} error={titleError}>
          <Input
            value={values.title}
            onChange={(e) => {
              setValues((v) => ({ ...v, title: e.target.value }));
              if (titleError && e.target.value.trim().length > 0) setTitleError(null);
            }}
            placeholder={mode.kind === 'create' ? '留空则使用文件名' : '请填写标题'}
          />
        </FormField>

        <FormField label='作者'>
          <Input
            value={values.author}
            onChange={(e) => setValues((v) => ({ ...v, author: e.target.value }))}
            placeholder='可选'
          />
        </FormField>

        <FormField label='分类'>
          <NativeSelect
            value={values.category}
            onChange={(next) => setValues((v) => ({ ...v, category: next }))}
            options={[{ value: '', label: '（未指定）' }, ...BOOK_CATEGORIES]}
          />
        </FormField>

        <FormField label='密级' required>
          <NativeSelect
            value={String(values.secrecyLevel)}
            onChange={(next) =>
              setValues((v) => ({ ...v, secrecyLevel: Number(next) as SecrecyLevel }))
            }
            options={SECRECY_LEVELS.map((s) => ({ value: String(s.value), label: s.label }))}
          />
        </FormField>

        {/* 可见部门 (visible-department) picker removed — the company no longer
            gates user-app visibility by department. Every uploaded/edited book
            is persisted as company-wide ('*') by the build helpers above, so it
            stays visible to all users; visibility is controlled by 密级 only. */}

        <FormField label={COLLECTION_LABELS.bookCollections}>
          <CollectionMultiSelect
            options={collections}
            value={values.collectionIds}
            onChange={(next) => setValues((v) => ({ ...v, collectionIds: next }))}
          />
        </FormField>

        <FormField label='简介'>
          {/* Textarea fallback — SGTP §9.8 chrome (72px tall, same border /
              focus tokens as Input). */}
          <textarea
            value={values.description}
            onChange={(e) => setValues((v) => ({ ...v, description: e.target.value }))}
            placeholder='可选，最长 500 字'
            maxLength={500}
            className='border-border bg-surface text-body-sm text-text-primary placeholder:text-text-tip focus:border-primary block min-h-[72px] w-full rounded-md border px-2 py-2 outline-none transition-colors hover:border-[#FFC28C] focus:shadow-[0_0_0_3px_#FFF1E5]'
          />
        </FormField>

        {error ? (
          <p role='alert' className='text-caption text-error'>
            {error}
          </p>
        ) : null}
      </form>
    </Drawer>
  );
}

function FormField({
  label,
  required,
  error,
  children,
}: {
  label: string;
  required?: boolean;
  error?: string | null;
  children: ReactNode;
}) {
  return (
    <div>
      {/* SGTP §11.5 says label above, control below — pure visual label. We
          render a span (not a `<label>` element) because the children may be
          a custom multi-select / file input that doesn't bind to a single
          form control. Accessibility-wise, the screen-reader text comes from
          the controls themselves (placeholders, aria-labels). */}
      <span className='mb-label-gap text-body-sm text-text-primary block'>
        {label}
        {required ? <span className='text-error'> *</span> : null}
      </span>
      {children}
      {error ? <p className='text-caption text-error mt-1'>{error}</p> : null}
    </div>
  );
}

function ReadOnlyFields({
  hash,
  format,
  fileSize,
}: {
  hash: string;
  format: string;
  fileSize: number;
}) {
  return (
    <div className='border-border-light text-body-sm text-text-secondary space-y-1 rounded-md border bg-[#F9F9FB] p-3'>
      <div>
        <span className='text-text-disabled mr-2'>哈希：</span>
        <code className='text-text-primary break-all'>{hash}</code>
      </div>
      <div>
        <span className='text-text-disabled mr-2'>格式：</span>
        <span className='text-text-primary'>{format}</span>
      </div>
      <div>
        <span className='text-text-disabled mr-2'>大小：</span>
        <span className='text-text-primary'>{fileSize} B</span>
      </div>
    </div>
  );
}

function NativeSelect({
  value,
  onChange,
  options,
}: {
  value: string;
  onChange: (next: string) => void;
  options: ReadonlyArray<{ value: string; label: string }>;
}) {
  return (
    <select
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className='border-border bg-surface text-body-sm text-text-primary focus:border-primary block h-8 w-full rounded-md border px-2 outline-none transition-colors hover:border-[#FFC28C] focus:shadow-[0_0_0_3px_#FFF1E5]'
    >
      {options.map((opt) => (
        <option key={opt.value} value={opt.value}>
          {opt.label}
        </option>
      ))}
    </select>
  );
}

/**
 * Multi-select for 书单 (collections) — Epic B. A stack of `<Checkbox />`-style
 * toggles (per forms.md §9.3 chrome) so the parent stays a single column (SGTP
 * doesn't ship a multi-tag Select atom). Options are data-driven from the
 * parent's loaded collections; an empty list renders the `noCollections` hint.
 */
function CollectionMultiSelect({
  options,
  value,
  onChange,
}: {
  options: CollectionOption[];
  value: string[];
  onChange: (next: string[]) => void;
}) {
  const set = useMemo(() => new Set(value), [value]);
  const toggle = (id: string) => {
    if (set.has(id)) onChange(value.filter((x) => x !== id));
    else onChange([...value, id]);
  };
  if (options.length === 0) {
    return <p className='text-caption text-text-tip'>{COLLECTION_LABELS.noCollections}</p>;
  }
  return (
    <div className='grid grid-cols-2 gap-2'>
      {options.map((opt) => {
        const checked = set.has(opt.id);
        return (
          <label
            key={opt.id}
            className='text-body-sm text-text-primary inline-flex cursor-pointer items-center gap-2'
          >
            <input
              type='checkbox'
              checked={checked}
              onChange={() => toggle(opt.id)}
              className='border-border accent-primary h-4 w-4 rounded-sm border'
            />
            {opt.name}
          </label>
        );
      })}
    </div>
  );
}
