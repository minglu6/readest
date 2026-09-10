import { NextResponse } from 'next/server';
import { Buffer } from 'node:buffer';
import { getDb } from '@/db/client';
import { isOcrHeld } from '@/db/schema';
import { canCurate, canManageBooks, filterBooksForUser, resolveUserFromRequest } from '@/libs/auth';
import { writeAudit } from '@/libs/audit';
import { createBookIfNew, listAllBooks } from '@/libs/books';
import { addBooksToCollection } from '@/libs/collections';
import { sha256Hex } from '@/libs/hash';
import { enqueueOcrJob } from '@/libs/ocr';
import { badRequestResponse, forbiddenResponse, unauthorizedResponse } from '@/libs/responses';
import { coverObjectKey, objectExists, putObject, rawObjectKey } from '@/libs/storage';
import { triggerCollectionChangeAsync, triggerSyncTickAsync } from '@/libs/syncTrigger';

export const runtime = 'nodejs';

/** Map a cover blob's content-type / filename to a lower-case image ext. */
function detectCoverExt(filename: string | undefined, mimeType: string | undefined): string {
  const lowerName = (filename ?? '').toLowerCase();
  const dot = lowerName.lastIndexOf('.');
  if (dot >= 0) {
    const ext = lowerName.slice(dot + 1);
    if (ext === 'jpeg') return 'jpg';
    if (['jpg', 'png', 'webp', 'gif', 'avif'].includes(ext)) return ext;
  }
  switch (mimeType) {
    case 'image/png':
      return 'png';
    case 'image/webp':
      return 'webp';
    case 'image/gif':
      return 'gif';
    case 'image/avif':
      return 'avif';
    default:
      return 'jpg';
  }
}

/** Map a Content-Type / filename hint to our internal format enum. */
function detectFormat(filename: string, mimeType?: string | null): string {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.pdf') || mimeType === 'application/pdf') return 'PDF';
  if (lower.endsWith('.epub') || mimeType === 'application/epub+zip') return 'EPUB';
  if (lower.endsWith('.mobi')) return 'MOBI';
  if (lower.endsWith('.azw3')) return 'AZW3';
  if (lower.endsWith('.cbz')) return 'CBZ';
  return 'UNKNOWN';
}

/**
 * Parse the `departments` multipart field (comma-separated allowed-dept codes;
 * '*' = company-wide).
 *
 * The admin upload form no longer exposes a department picker — the company
 * doesn't gate user-app visibility by department anymore. So when the field is
 * absent/blank we default to company-wide (`['*']`) instead of `null`. This is
 * the server-side guard for the visibility invariant: an empty/null department
 * set makes the fan-out (`expandDepartments`) materialise the book for NOBODY,
 * which would make every upload invisible in the user app. Visibility is now
 * controlled solely by 密级 (secrecy_level).
 */
function parseDepartments(raw: string | null): string[] {
  if (!raw) return ['*'];
  const parts = raw
    .split(',')
    .map((p) => p.trim())
    .filter((p) => p.length > 0);
  return parts.length > 0 ? parts : ['*'];
}

/**
 * Parse the optional `collection_ids` multipart field — a comma-separated list
 * of 书单 ids the freshly-uploaded book should join (Epic B). Returns a deduped
 * id array (empty when absent / blank).
 */
function parseCollectionIds(raw: string | null): string[] {
  if (!raw) return [];
  const parts = raw
    .split(',')
    .map((p) => p.trim())
    .filter((p) => p.length > 0);
  return [...new Set(parts)];
}

function parseSecrecyLevel(raw: string | null): 0 | 1 | 2 | 3 {
  if (!raw) return 0;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0 || n > 3) return 0;
  return n as 0 | 1 | 2 | 3;
}

/**
 * `POST /api/admin/books`
 *
 * multipart/form-data with fields:
 *   - file (required): the book file
 *   - title (optional): defaults to filename without extension
 *   - author (optional)
 *   - category (optional)
 *   - departments (optional, comma-separated, e.g. "HR,ENG"; '*' = company-wide)
 *   - secrecy_level (optional, 0..3, default 0)
 *   - description (optional)
 *
 * Only `SUPER_ADMIN` may upload (`canManageBooks`) — alice/bob (NORMAL_USER)
 * and carol (CURATOR) all get 403. Curation (书单) is decoupled from书目录入:
 * a CURATOR runs运营位 but never touches the catalog.
 *
 * Hash dedupe: if the same content already exists, returns the existing
 * row with `created: false` and skips the S3 PUT.
 */
export async function POST(request: Request): Promise<NextResponse> {
  const user = await resolveUserFromRequest(request);
  if (!user) return unauthorizedResponse();
  if (!canManageBooks(user)) {
    return forbiddenResponse('Only SUPER_ADMIN may upload books');
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch (err) {
    // The most common cause here in Next.js 16 is the middleware body
    // buffer truncating an oversized upload — the multipart payload then
    // loses its closing boundary and `formData()` throws. Surface that
    // explicitly so the operator doesn't chase a Content-Type red herring.
    const message = err instanceof Error ? err.message : String(err);
    return badRequestResponse(
      `multipart/form-data 解析失败：${message}。如文件较大请检查 middlewareClientMaxBodySize 配置`,
    );
  }

  const file = form.get('file');
  if (!(file instanceof File)) {
    return badRequestResponse('Missing file field');
  }
  if (file.size === 0) {
    return badRequestResponse('Uploaded file is empty');
  }

  const buf = Buffer.from(await file.arrayBuffer());
  const hash = sha256Hex(buf);
  const filename = file.name || 'untitled';
  const format = detectFormat(filename, file.type);
  const fileKey = rawObjectKey(hash, format === 'UNKNOWN' ? 'bin' : format);

  // Optional cover — extracted client-side (see libs/coverExtract.ts) and sent
  // as the `cover` multipart field. Absent / empty is fine: the book just has
  // no cover. We content-address the cover key by the book hash so it stays in
  // lockstep with the raw file + dedupe semantics.
  const coverField = form.get('cover');
  let coverBuf: Buffer | null = null;
  let coverKey: string | null = null;
  let coverContentType = 'image/jpeg';
  if (coverField instanceof File && coverField.size > 0) {
    coverBuf = Buffer.from(await coverField.arrayBuffer());
    coverContentType = coverField.type || 'image/jpeg';
    const coverExt = detectCoverExt(coverField.name, coverField.type || undefined);
    coverKey = coverObjectKey(hash, coverExt);
  }

  const titleRaw = form.get('title');
  const title =
    typeof titleRaw === 'string' && titleRaw.trim().length > 0
      ? titleRaw.trim()
      : filename.replace(/\.[^.]+$/, '');

  const authorRaw = form.get('author');
  const author =
    typeof authorRaw === 'string' && authorRaw.trim().length > 0 ? authorRaw.trim() : null;

  const departments = parseDepartments(form.get('departments') as string | null);
  const secrecyLevel = parseSecrecyLevel(form.get('secrecy_level') as string | null);
  const categoryRaw = form.get('category');
  const category =
    typeof categoryRaw === 'string' && categoryRaw.trim().length > 0 ? categoryRaw.trim() : null;
  const descRaw = form.get('description');
  const description =
    typeof descRaw === 'string' && descRaw.trim().length > 0 ? descRaw.trim() : null;
  const collectionIds = parseCollectionIds(form.get('collection_ids') as string | null);

  const needsOcrRaw = form.get('needs_ocr');
  const needsOcr =
    format === 'PDF' &&
    (needsOcrRaw === '1' || needsOcrRaw === 'true' || needsOcrRaw === 'yes');

  const { db } = getDb();
  const result = await createBookIfNew(db, {
    hash,
    format,
    title,
    author,
    fileKey,
    fileSize: buf.length,
    coverKey,
    ocrStatus: needsOcr ? 'queued' : null,
    metadata: {
      category,
      departments,
      secrecyLevel,
      description,
    },
  });

  // Upload to MinIO only when this is a new book OR when the object isn't
  // already there (defensive — handles a partially-failed previous upload).
  if (result.created || !(await objectExists(result.book.fileKey))) {
    const contentType = file.type || 'application/octet-stream';
    await putObject(result.book.fileKey, buf, contentType);
  }

  // Upload the cover when we have one AND the row now carries a coverKey —
  // covers both the fresh-create path and the dedupe backfill path
  // (`coverBackfilled`). On a dedupe hit where the existing row already had a
  // cover, `result.book.coverKey` is the old key and we skip the PUT.
  if (coverBuf && result.book.coverKey === coverKey && coverKey) {
    if (result.created || result.coverBackfilled || !(await objectExists(coverKey))) {
      await putObject(coverKey, coverBuf, coverContentType);
    }
  }

  // Audit only on first creation (dedupe path doesn't change anything).
  if (result.created) {
    try {
      await writeAudit(db, {
        userNo: user.userNo,
        bookId: result.book.id,
        action: 'upload',
        details: {
          kind: 'upload',
          title: result.book.title,
          hash: result.book.hash,
          format: result.book.format,
          fileSize: result.book.fileSize,
        },
      });
    } catch (err) {
      console.error('Failed to write upload audit row', err);
    }
  }

  // Epic B — join the book to any selected 书单 (collections). Runs on both
  // create + dedupe paths: re-uploading an existing book to add it to a new
  // collection is a valid flow. `addBooksToCollection` is idempotent
  // (composite-PK `ON CONFLICT DO NOTHING`), so re-adding is a no-op. Best
  // effort — a collection-write failure must not fail the upload (the book +
  // file are already committed); we log + still return the book.
  if (collectionIds.length > 0) {
    try {
      for (const collectionId of collectionIds) {
        await addBooksToCollection(db, collectionId, [result.book.id]);
      }
      triggerCollectionChangeAsync('membership', {
        bookIds: [result.book.id],
      });
    } catch (err) {
      console.error('Failed to add uploaded book to collections', { collectionIds, err });
    }
  }

  let ocrEnqueued = false;
  if (needsOcr && result.created) {
    try {
      await enqueueOcrJob(db, { bookId: result.book.id, srcKey: result.book.fileKey });
      ocrEnqueued = true;
    } catch (err) {
      console.error('Failed to enqueue OCR job', err);
      throw err;
    }
  }

  // Hold sync while OCR is queued/processing/failed. Digital PDFs + non-OCR
  // uploads fan out immediately as before.
  if (!isOcrHeld(ocrEnqueued ? 'queued' : result.book.ocrStatus)) {
    triggerSyncTickAsync(result.book.id);
  }

  return NextResponse.json(
    {
      id: result.book.id,
      hash: result.book.hash,
      title: result.book.title,
      author: result.book.author,
      format: result.book.format,
      fileSize: result.book.fileSize,
      coverKey: result.book.coverKey,
      created: result.created,
      ocrStatus: result.book.ocrStatus ?? (ocrEnqueued ? 'queued' : null),
      ocrEnqueued,
      metadata: {
        category: result.book.metadata.category,
        departments: result.book.metadata.departments,
        secrecyLevel: result.book.metadata.secrecyLevel,
        description: result.book.metadata.description,
      },
    },
    { status: result.created ? 201 : 200 },
  );
}

/**
 * `GET /api/admin/books` — catalog listing for admin tooling. CURATOR +
 * SUPER_ADMIN may use this (a CURATOR needs to browse books to curate书单):
 *
 *   - SUPER_ADMIN → the full raw catalog, unfiltered.
 *   - CURATOR     → `filterBooksForUser` applied, so only books within their
 *                   密级/部门 reach come back — never leak books they can't see.
 *
 * NORMAL_USER gets 403; the OPDS feed is the per-user read surface for them.
 */
export async function GET(request: Request): Promise<NextResponse> {
  const user = await resolveUserFromRequest(request);
  if (!user) return unauthorizedResponse();
  if (!canCurate(user)) {
    return forbiddenResponse('需要策展或管理员权限');
  }

  const { db } = getDb();
  const all = await listAllBooks(db);
  // SUPER_ADMIN sees the raw catalog; a CURATOR is visibility-filtered so the
  // admin list never exposes books outside their reach (parity with the SSR
  // /books page + the single-book GET gate).
  const visible = user.roles.includes('SUPER_ADMIN') ? all : filterBooksForUser(user, all);
  return NextResponse.json({
    books: visible.map((b) => ({
      id: b.id,
      hash: b.hash,
      title: b.title,
      author: b.author,
      format: b.format,
      fileSize: b.fileSize,
      uploadedAt: b.uploadedAt.toISOString(),
      metadata: b.metadata,
    })),
  });
}
