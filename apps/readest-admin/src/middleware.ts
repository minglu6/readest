/**
 * Edge middleware — enforces SSO auth before any admin page renders.
 *
 * Behaviour:
 *
 *   - `/auth` + `/auth/callback` + `/api/auth/sungrow/*`  → always allowed
 *     (this is where unauthenticated users land or where the BFF lives).
 *   - All other paths:
 *       production → require the `sso-access-token` cookie. Missing ⇒
 *                     redirect to `/auth?next=<original-path>`.
 *       dev / test → permissive (the `X-Mock-User` header / `mock-user`
 *                     cookie path is still allowed so existing 143 admin
 *                     tests + UserSwitcher dev flow keep working).
 *
 * The middleware runs on the Edge runtime; it MUST stay free of the
 * `node:` / `pg` deps (no DB access here). Per-page auth still re-resolves
 * the user via `resolveUserFromRequest`; this gate just stops totally
 * unauth'd traffic from rendering even the shell.
 */
import { NextResponse, type NextRequest } from 'next/server';

/**
 * Public path prefixes — these MUST NOT be guarded by the SSO cookie check.
 *
 * Entries are matched as prefixes (the pathname must equal the prefix exactly
 * OR start with `${prefix}/`). Trailing slashes are NOT used in the entries
 * to keep the matching rule a single, easy-to-reason-about check.
 *
 *   `/auth`     → covers `/auth`, `/auth/`, `/auth/callback`
 *   `/api/auth` → covers `/api/auth/sungrow/{exchange,refresh,logout}` so the
 *                 BFF can run BEFORE the user has any SSO cookie set.
 */
const PUBLIC_PATHS = ['/auth', '/api/auth'];

function isPublicPath(pathname: string): boolean {
  return PUBLIC_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

export function middleware(request: NextRequest): NextResponse {
  const { pathname } = request.nextUrl;
  // Static assets bypass — Next.js's middleware matcher below already
  // excludes `/_next/static` etc., but keep this guard so we can flip the
  // matcher to broader patterns later without re-introducing the bug.
  if (
    pathname.startsWith('/_next') ||
    pathname.startsWith('/favicon') ||
    pathname.includes('.') // .css, .js, etc.
  ) {
    // No pathname header needed for static assets.
    return NextResponse.next();
  }

  // Echo the pathname into a custom request header so server components
  // (specifically `<AdminLayout>`) can branch on it without touching the
  // window object. Required because Next.js App Router headers() doesn't
  // include the request URL itself.
  const reqHeaders = new Headers(request.headers);
  reqHeaders.set('x-pathname', pathname);
  const pathPassthrough = NextResponse.next({ request: { headers: reqHeaders } });

  if (isPublicPath(pathname)) {
    return pathPassthrough;
  }

  // Dev / test never blocks — the mock auth path lives downstream.
  if (process.env['NODE_ENV'] !== 'production') {
    return pathPassthrough;
  }

  const hasSso = request.cookies.get('sso-access-token');
  if (hasSso?.value) {
    return pathPassthrough;
  }

  // Redirect to login, carrying the original path as `next` so callback
  // can route back.
  const url = request.nextUrl.clone();
  url.pathname = '/auth';
  url.search = `?next=${encodeURIComponent(pathname)}`;
  return NextResponse.redirect(url);
}

export const config = {
  matcher: [
    // Exclude Next.js internals + static files. The `isPublicPath` check
    // above handles `/auth` + `/api/auth/*`.
    '/((?!_next/static|_next/image|favicon.ico|.*\\.(?:js|css|svg|png|jpg|jpeg|webp|ico)).*)',
  ],
};
