/**
 * `GET /books/:id` — placeholder detail page.
 *
 * The PRD explicitly scopes this task to a **minimal skeleton** detail
 * page; the full SGTP §10.4 detail page (sectioned 4-column read-only
 * grid + edit-mode toggle + drawer floating button) is reserved for
 * later P1-x tasks.
 *
 * The page renders:
 *
 * - A heading-2 title (`text-heading-2`) with the book title
 * - A simple two-column `<dl>` showing author / format / secrecy / departments /
 *   description (the labels that are guaranteed-present today)
 * - A "下载文件" anchor to the OPDS acquisition endpoint
 * - A "返回列表" anchor back to `/books`
 *
 * Auth model matches the list page — read `X-Mock-User` via `next/headers`
 * and reuse `resolveUserFromRequest`. Non-admins see the book if visibility
 * allows; missing books return Next's 404 page via `notFound()`.
 */
import { headers } from 'next/headers';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import Button from '@/components/Button';
import SecrecyBadge from '@/components/SecrecyBadge';
import { getDb } from '@/db/client';
import { bookVisibleToUser, resolveUserFromRequest } from '@/libs/auth';
import { findBookById } from '@/libs/books';
import { type SecrecyLevel } from '@/libs/business';
import { formatBytes, formatDateTime } from '@/libs/format';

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
            请在请求头加上 <code>X-Mock-User</code>（例如 admin）。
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
          <div className='mt-section'>
            <Link href='/books'>
              <Button variant='secondary'>返回列表</Button>
            </Link>
          </div>
        </div>
      </main>
    );
  }

  return (
    <main className='p-page-x'>
      <div className='bg-surface p-card space-y-section max-w-3xl rounded-lg'>
        <h1 className='text-heading-2 text-text-primary'>{book.title}</h1>

        <dl className='gap-x-card text-body-sm grid grid-cols-2 gap-y-2'>
          <dt className='text-text-secondary'>作者</dt>
          <dd className='text-text-primary'>{book.author ?? '—'}</dd>

          <dt className='text-text-secondary'>格式</dt>
          <dd className='text-text-primary'>{book.format}</dd>

          <dt className='text-text-secondary'>大小</dt>
          <dd className='text-text-primary'>{formatBytes(book.fileSize)}</dd>

          <dt className='text-text-secondary'>密级</dt>
          <dd>
            <SecrecyBadge level={book.metadata.secrecyLevel as SecrecyLevel} />
          </dd>

          <dt className='text-text-secondary'>部门</dt>
          <dd className='text-text-primary'>
            {book.metadata.departments && book.metadata.departments.length > 0
              ? book.metadata.departments.join('、')
              : '—'}
          </dd>

          <dt className='text-text-secondary'>分类</dt>
          <dd className='text-text-primary'>{book.metadata.category ?? '—'}</dd>

          <dt className='text-text-secondary'>上传时间</dt>
          <dd className='text-text-primary'>{formatDateTime(book.uploadedAt)}</dd>

          <dt className='text-text-secondary'>简介</dt>
          <dd className='text-text-primary'>{book.metadata.description ?? '—'}</dd>
        </dl>

        <div className='pt-section border-border-light flex gap-2 border-t'>
          <a href={`/opds/v1/books/${book.id}/file`}>
            <Button variant='primary'>下载文件</Button>
          </a>
          <Link href='/books'>
            <Button variant='secondary'>返回列表</Button>
          </Link>
        </div>
      </div>
    </main>
  );
}
