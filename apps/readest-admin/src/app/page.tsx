import { redirect } from 'next/navigation';

/**
 * Admin root (`/`) — redirect straight to the books management page.
 *
 * The legacy API-skeleton landing (a `POST /api/admin/books` cheatsheet that
 * still referenced the removed `X-Mock-User` mock-auth flow) is obsolete now
 * that the real admin UI lives at `/books`. `/books` itself gates auth — it
 * redirects unauthenticated visitors to `/auth` (iSungrow SSO) — so the root
 * simply forwards there and the auth/redirect chain takes over.
 */
export default function Page() {
  redirect('/books');
}
