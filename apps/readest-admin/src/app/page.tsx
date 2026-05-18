import Button from '@/components/Button';

/**
 * Admin landing page.
 *
 * Demonstrates the SGTP base palette (`.trellis/spec/readest-admin/frontend/`):
 *
 * - Body background is `#F2F4F8` (`background` token, applied via globals.css)
 * - Content sits on a white `surface` card with `card` (24px) inner padding
 * - h1 uses the SGTP `heading-2` scale (24px / 700 / 1.3)
 * - Body copy uses `body` (15px / 400 / 1.6)
 * - `<code>` uses `body-sm` (14px) on a light fill — the same chrome we'd
 *   use elsewhere for inline tokens
 * - The "View OPDS feed" call-to-action is the SGTP filled-primary button
 *   (#FF9233), our first reusable atomic component
 */
export default function Page() {
  return (
    <main className='p-card mx-auto max-w-3xl'>
      <div className='bg-surface p-card rounded-lg'>
        <h1 className='mb-section text-heading-2 text-text-primary'>SunReader Admin</h1>
        <p className='mb-section text-body text-text-primary'>
          Backend skeleton for the Sungrow enterprise library. Admin UI lands in P1; for now use:
        </p>
        <ul className='mb-section text-body text-text-primary space-y-2'>
          <li>
            <code className='bg-table-head-background text-body-sm text-text-primary rounded-sm px-2 py-0.5'>
              POST /api/admin/books
            </code>{' '}
            — upload (multipart)
          </li>
          <li>
            <code className='bg-table-head-background text-body-sm text-text-primary rounded-sm px-2 py-0.5'>
              GET /api/admin/books
            </code>{' '}
            — raw catalog (admin only)
          </li>
          <li>
            <code className='bg-table-head-background text-body-sm text-text-primary rounded-sm px-2 py-0.5'>
              GET /opds/v1/feed
            </code>{' '}
            — OPDS 2.0 JSON feed (user-filtered)
          </li>
          <li>
            <code className='bg-table-head-background text-body-sm text-text-primary rounded-sm px-2 py-0.5'>
              GET /opds/v1/books/:id/file
            </code>{' '}
            — acquisition redirect
          </li>
        </ul>
        <p className='mb-section text-body text-text-primary'>
          All routes require the{' '}
          <code className='bg-table-head-background text-body-sm text-text-primary rounded-sm px-2 py-0.5'>
            X-Mock-User
          </code>{' '}
          header. See the README for the end-to-end demo flow.
        </p>
        <div className='flex gap-2'>
          <a href='/opds/v1/feed'>
            <Button variant='primary'>View OPDS feed</Button>
          </a>
          <a href='/api/admin/books'>
            <Button variant='secondary'>View catalog (admin)</Button>
          </a>
        </div>
      </div>
    </main>
  );
}
