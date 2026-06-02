/**
 * `GET /books/:id` — book detail page.
 *
 * Server component: fetches the book + metadata via `findBookById`, gates the
 * view on SUPER_ADMIN + visibility, and renders the SGTP §10.4 detail page
 * shape (read-only metadata grid + action bar). The interactive surface
 * (edit / delete + drawer + confirm dialog) lives in the client component
 * `<BookDetailActions />` so the metadata grid stays pure SSR.
 *
 * Layout (page-patterns.md §10.4):
 *
 * - Left: file metadata card (hash / size / format / uploaded-at) — pure
 *   display, never an input shell.
 * - Right: business metadata card (title / author / category / secrecy /
 *   departments / description / published-at).
 * - Bottom: action bar (`<BookDetailActions />`).
 *
 * The action bar is rendered as a fixed bottom bar per §10.2 (Create) and
 * §10.3 (Edit) — Detail technically doesn't mandate a fixed bar, but we
 * follow the §10.4 "section order matches Edit page exactly" rule so the
 * action bar stays at the bottom.
 */
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import SecrecyBadge from '@/components/SecrecyBadge';
import { getDb } from '@/db/client';
import { bookVisibleToUser, resolveUserFromRequest } from '@/libs/auth';
import { findBookById } from '@/libs/books';
import { listCollectionIdsForBook, listCollectionsWithCounts } from '@/libs/collections';
import {
  COLLECTION_LABELS,
  getBookCategoryLabel,
  getDepartmentLabel,
  type SecrecyLevel,
} from '@/libs/business';
import { formatBytes, formatDateTime } from '@/libs/format';
import { getBookCoverUrl } from '@/libs/storage';
import BookDetailActions from './BookDetailActions';

export const runtime = 'nodejs';

async function buildRequestFromIncoming(): Promise<Request> {
  const h = await headers();
  return new Request('http://localhost/books', { headers: h });
}

export default async function BookDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  const request = await buildRequestFromIncoming();
  const user = await resolveUserFromRequest(request);

  if (!user) {
    return (
      <main className='p-page-x'>
        <div className='bg-surface p-card rounded-lg'>
          <h1 className='text-heading-2 text-text-primary mb-section'>未登录</h1>
          <p className='text-body text-text-primary'>
            请在请求头加上 <code>X-Mock-User</code>（例如 admin），或使用顶部用户切换。
          </p>
        </div>
      </main>
    );
  }

  const { db } = getDb();
  const book = await findBookById(db, id);
  if (!book) return notFound();

  if (!user.roles.includes('SUPER_ADMIN') && !bookVisibleToUser(user, book)) {
    return (
      <main className='p-page-x'>
        <div className='bg-surface p-card rounded-lg'>
          <h1 className='text-heading-2 text-text-primary mb-section'>无权访问</h1>
          <p className='text-body text-text-primary'>当前用户无权查看本条书目。</p>
        </div>
      </main>
    );
  }

  // Only SUPER_ADMIN sees edit + delete chrome. Normal users see a read-only
  // version with just the download link (matches the existing visibility
  // gate on the OPDS / acquisition endpoint).
  const canMutate = user.roles.includes('SUPER_ADMIN');

  // Epic B — load all collections + this book's membership so we can render
  // the "所属书单" chips and prefill the edit drawer's multi-select.
  const [allCollections, bookCollectionIds] = await Promise.all([
    listCollectionsWithCounts(db),
    listCollectionIdsForBook(db, id),
  ]);
  const collectionOptions = allCollections.map((c) => ({ id: c.id, name: c.name }));
  const bookCollectionIdSet = new Set(bookCollectionIds);
  const bookCollectionNames = allCollections
    .filter((c) => bookCollectionIdSet.has(c.id))
    .map((c) => c.name);

  // Presign the cover (5-min TTL default) so the <img> can load it from MinIO.
  // Null when the book has no cover (e.g. uploaded before A2, or an
  // unsupported format) — the JSX falls back to the placeholder.
  let coverUrl: string | null = null;
  try {
    coverUrl = await getBookCoverUrl(book.coverKey);
  } catch (err) {
    console.error('Failed to presign book cover URL', err);
  }

  return (
    <main className='p-page-x space-y-section'>
      <header className='space-y-2'>
        <h1 className='text-heading-2 text-text-primary'>{book.title}</h1>
        <p className='text-body-sm text-text-secondary'>书目详情</p>
      </header>

      {/* Two-column grid: file info on the left, business metadata on the right.
          Falls back to a single column on narrow viewports (Tailwind default). */}
      <div className='gap-section grid grid-cols-1 md:grid-cols-[280px_minmax(0,1fr)]'>
        <section className='bg-surface p-card rounded-lg'>
          <h2 className='text-heading-4 text-text-primary mb-section'>文件信息</h2>
          {/* Real cover when the book has one (presigned MinIO URL); otherwise
              the placeholder. Covers are extracted on upload (A2). */}
          {coverUrl ? (
            // biome-ignore lint/performance/noImgElement: presigned MinIO URLs are short-lived + external; next/image optimization is not configured for them.
            <img
              src={coverUrl}
              alt={`${book.title} 封面`}
              className='border-border-light mb-section h-40 w-full rounded-md border bg-[#F9F9FB] object-contain'
            />
          ) : (
            <div className='border-border-light mb-section flex h-40 items-center justify-center rounded-md border bg-[#F9F9FB]'>
              <span className='text-caption text-text-tip'>封面占位</span>
            </div>
          )}
          <dl className='text-body-sm space-y-2'>
            <div>
              <dt className='text-text-secondary'>哈希</dt>
              <dd className='text-text-primary break-all'>{book.hash}</dd>
            </div>
            <div>
              <dt className='text-text-secondary'>格式</dt>
              <dd className='text-text-primary'>{book.format}</dd>
            </div>
            <div>
              <dt className='text-text-secondary'>大小</dt>
              <dd className='text-text-primary'>{formatBytes(book.fileSize)}</dd>
            </div>
            <div>
              <dt className='text-text-secondary'>上传时间</dt>
              <dd className='text-text-primary'>{formatDateTime(book.uploadedAt)}</dd>
            </div>
          </dl>
        </section>

        <section className='bg-surface p-card rounded-lg'>
          <h2 className='text-heading-4 text-text-primary mb-section'>书目元信息</h2>
          <dl className='gap-x-card text-body-sm grid grid-cols-1 gap-y-3 md:grid-cols-2'>
            <div>
              <dt className='text-text-secondary'>标题</dt>
              <dd className='text-text-primary'>{book.title}</dd>
            </div>
            <div>
              <dt className='text-text-secondary'>作者</dt>
              <dd className='text-text-primary'>{book.author ?? '—'}</dd>
            </div>
            <div>
              <dt className='text-text-secondary'>分类</dt>
              <dd className='text-text-primary'>
                {book.metadata.category ? getBookCategoryLabel(book.metadata.category) : '—'}
              </dd>
            </div>
            <div>
              <dt className='text-text-secondary'>密级</dt>
              <dd>
                <SecrecyBadge level={book.metadata.secrecyLevel as SecrecyLevel} />
              </dd>
            </div>
            <div className='md:col-span-2'>
              <dt className='text-text-secondary'>可见部门</dt>
              <dd className='text-text-primary'>
                {book.metadata.departments && book.metadata.departments.length > 0
                  ? book.metadata.departments.map((d) => getDepartmentLabel(d)).join('、')
                  : '—'}
              </dd>
            </div>
            <div className='md:col-span-2'>
              <dt className='text-text-secondary'>{COLLECTION_LABELS.bookCollections}</dt>
              <dd className='mt-1'>
                {bookCollectionNames.length > 0 ? (
                  <div className='flex flex-wrap gap-1'>
                    {bookCollectionNames.map((name) => (
                      <span
                        key={name}
                        className='border-border-light bg-table-head-background text-caption text-text-primary inline-flex items-center rounded-md border px-2 py-0.5'
                      >
                        {name}
                      </span>
                    ))}
                  </div>
                ) : (
                  <span className='text-text-primary'>—</span>
                )}
              </dd>
            </div>
            <div className='md:col-span-2'>
              <dt className='text-text-secondary'>所需角色</dt>
              <dd className='text-text-primary'>
                {book.metadata.requiredRoles && book.metadata.requiredRoles.length > 0
                  ? book.metadata.requiredRoles.join('、')
                  : '—'}
              </dd>
            </div>
            <div>
              <dt className='text-text-secondary'>发布时间</dt>
              <dd className='text-text-primary'>
                {book.metadata.publishedAt ? formatDateTime(book.metadata.publishedAt) : '—'}
              </dd>
            </div>
            <div className='md:col-span-2'>
              <dt className='text-text-secondary'>简介</dt>
              <dd className='text-text-primary whitespace-pre-wrap'>
                {book.metadata.description ?? '—'}
              </dd>
            </div>
          </dl>
        </section>
      </div>

      <section className='bg-surface p-card rounded-lg'>
        {canMutate ? (
          <BookDetailActions
            bookId={book.id}
            title={book.title}
            hash={book.hash}
            format={book.format}
            fileSize={book.fileSize}
            fileHref={`/opds/v1/books/${book.id}/file`}
            collections={collectionOptions}
            initial={{
              title: book.title,
              author: book.author ?? '',
              category: book.metadata.category ?? '',
              departments: book.metadata.departments ?? [],
              secrecyLevel: book.metadata.secrecyLevel as SecrecyLevel,
              description: book.metadata.description ?? '',
              collectionIds: bookCollectionIds,
            }}
          />
        ) : (
          <div className='flex gap-2'>
            <a href={`/opds/v1/books/${book.id}/file`}>
              <span className='bg-primary text-body-sm text-surface inline-flex h-8 items-center rounded-md px-4'>
                下载文件
              </span>
            </a>
            <a href='/books'>
              <span className='border-border bg-surface text-body-sm text-text-primary inline-flex h-8 items-center rounded-md border px-4'>
                返回列表
              </span>
            </a>
          </div>
        )}
      </section>
    </main>
  );
}
