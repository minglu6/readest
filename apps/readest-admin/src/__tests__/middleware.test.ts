/**
 * Edge middleware — SSO guard + public-path matrix.
 *
 * The middleware is the FIRST production gate that decides whether a request
 * reaches the page tree or gets bounced to /auth. The two most expensive
 * mistakes here are:
 *
 *   1. Treating a BFF route (`/api/auth/sungrow/exchange`) as guarded, which
 *      would deadlock the OAuth callback flow (the user has no SSO cookie at
 *      that point — they're trying to obtain one).
 *   2. Letting an authenticated path fall through without a cookie in
 *      production.
 *
 * Both paths get explicit coverage below.
 */
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { middleware } from '@/middleware';

// `NextRequest` is a class but we only need a thin stub: `.nextUrl`, `.cookies`,
// and `.headers`. The middleware narrows on those three so we don't need the
// full Edge runtime here.
/**
 * `NextRequest#nextUrl` carries a `.clone()` method that returns a writable
 * `URL`. Vanilla `URL` doesn't, so we attach a shim that produces a fresh
 * `URL` instance pointing at the same href. The middleware mutates the clone
 * for the redirect path, never the original.
 */
function buildNextUrlStub(pathname: string): URL & { clone(): URL } {
  const base = new URL(`http://localhost${pathname}`);
  Object.defineProperty(base, 'clone', {
    value: () => new URL(base.toString()),
    enumerable: false,
  });
  return base as URL & { clone(): URL };
}

function buildRequest(opts: {
  pathname: string;
  cookie?: string;
}): Parameters<typeof middleware>[0] {
  const cookieMap = new Map<string, { name: string; value: string }>();
  if (opts.cookie) {
    for (const part of opts.cookie.split(';')) {
      const eq = part.indexOf('=');
      if (eq < 0) continue;
      const name = part.slice(0, eq).trim();
      const value = part.slice(eq + 1).trim();
      cookieMap.set(name, { name, value });
    }
  }
  // Minimal NextRequest stub. We only stub the surface the middleware reaches.
  return {
    nextUrl: buildNextUrlStub(opts.pathname),
    cookies: {
      get: (name: string) => cookieMap.get(name),
    },
    headers: new Headers(opts.cookie ? { cookie: opts.cookie } : {}),
  } as unknown as Parameters<typeof middleware>[0];
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('middleware — public path matrix', () => {
  beforeEach(() => {
    vi.stubEnv('NODE_ENV', 'production');
  });

  test('/auth is public (login page)', () => {
    const res = middleware(buildRequest({ pathname: '/auth' }));
    // Public passthrough is `NextResponse.next` — status 200, no Location.
    expect(res.status).toBe(200);
    expect(res.headers.get('location')).toBeNull();
  });

  test('/auth/callback is public (OAuth callback)', () => {
    const res = middleware(buildRequest({ pathname: '/auth/callback' }));
    expect(res.status).toBe(200);
    expect(res.headers.get('location')).toBeNull();
  });

  test('/api/auth/sungrow/exchange is public (BFF — runs before cookie exists)', () => {
    const res = middleware(buildRequest({ pathname: '/api/auth/sungrow/exchange' }));
    expect(res.status).toBe(200);
    expect(res.headers.get('location')).toBeNull();
  });

  test('/api/auth/sungrow/refresh is public (BFF)', () => {
    const res = middleware(buildRequest({ pathname: '/api/auth/sungrow/refresh' }));
    expect(res.status).toBe(200);
    expect(res.headers.get('location')).toBeNull();
  });

  test('/api/auth/sungrow/logout is public (BFF — runs to clear cookies)', () => {
    const res = middleware(buildRequest({ pathname: '/api/auth/sungrow/logout' }));
    expect(res.status).toBe(200);
    expect(res.headers.get('location')).toBeNull();
  });

  test('non-prefix overlap: /authorize does NOT slip past as /auth', () => {
    const res = middleware(buildRequest({ pathname: '/authorize' }));
    // Production + no cookie → redirect to /auth.
    expect(res.status).toBeGreaterThanOrEqual(300);
    expect(res.status).toBeLessThan(400);
    expect(res.headers.get('location')).toContain('/auth?next=');
  });
});

describe('middleware — production cookie guard', () => {
  beforeEach(() => {
    vi.stubEnv('NODE_ENV', 'production');
  });

  test('redirects /books to /auth?next=/books when no SSO cookie', () => {
    const res = middleware(buildRequest({ pathname: '/books' }));
    expect(res.status).toBeGreaterThanOrEqual(300);
    expect(res.status).toBeLessThan(400);
    const loc = res.headers.get('location') ?? '';
    expect(loc).toContain('/auth');
    expect(loc).toContain(`next=${encodeURIComponent('/books')}`);
  });

  test('lets /books through when sso-access-token cookie is present', () => {
    const res = middleware(buildRequest({ pathname: '/books', cookie: 'sso-access-token=ABC' }));
    expect(res.status).toBe(200);
    expect(res.headers.get('location')).toBeNull();
  });

  test('mock-user cookie alone does NOT pass production guard', () => {
    const res = middleware(buildRequest({ pathname: '/books', cookie: 'mock-user=admin' }));
    expect(res.status).toBeGreaterThanOrEqual(300);
    expect(res.status).toBeLessThan(400);
  });
});

describe('middleware — dev / test never blocks', () => {
  test('dev: /books passes without any cookie', () => {
    vi.stubEnv('NODE_ENV', 'development');
    const res = middleware(buildRequest({ pathname: '/books' }));
    expect(res.status).toBe(200);
  });

  test('test: /books passes without any cookie', () => {
    vi.stubEnv('NODE_ENV', 'test');
    const res = middleware(buildRequest({ pathname: '/books' }));
    expect(res.status).toBe(200);
  });
});
