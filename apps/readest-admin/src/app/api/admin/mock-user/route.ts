/**
 * `POST /api/admin/mock-user` — switch the in-browser mock user.
 *
 * Writes the `mock-user` cookie that `resolveUserFromRequest` consults
 * (alongside the `X-Mock-User` header). The cookie has:
 *
 * - `path=/`               — every admin route reads it
 * - `httpOnly=false`       — the UserSwitcher needs to read it for visual
 *                            highlighting; this is a mock auth shim, not a
 *                            real session cookie
 * - `sameSite=lax`         — submit on top-level navigation, block CSRF
 * - `maxAge=60*60*24*7`    — 7 days, matches the "remember mock user" UX
 *
 * Validation: the body must name one of the known mock users. Unknown user
 * codes get a 400 — we don't accidentally write a cookie that would later
 * fail `getUserPermissions` and force the user back into the unauth state
 * after a hard reload.
 *
 * P1 SSO: this route disappears when real auth lands.
 */
import { NextResponse } from 'next/server';
import { getUserPermissions, MOCK_USER_COOKIE } from '@/libs/auth';
import { badRequestResponse } from '@/libs/responses';

export const runtime = 'nodejs';

type MockUserBody = { userCode?: unknown };

export async function POST(request: Request): Promise<NextResponse> {
  let body: MockUserBody;
  try {
    body = (await request.json()) as MockUserBody;
  } catch {
    return badRequestResponse('Expected JSON body { userCode: string }');
  }

  const userCode = typeof body.userCode === 'string' ? body.userCode.trim() : '';
  if (userCode.length === 0) {
    return badRequestResponse('userCode is required');
  }

  // Reject unknown users up front — better UX than a silent failure later.
  const perms = await getUserPermissions(userCode);
  if (!perms) {
    return badRequestResponse(`Unknown mock user: ${userCode}`);
  }

  const res = NextResponse.json({ userCode });
  res.cookies.set(MOCK_USER_COOKIE, userCode, {
    path: '/',
    httpOnly: false,
    sameSite: 'lax',
    maxAge: 60 * 60 * 24 * 7,
  });
  return res;
}

/**
 * `DELETE /api/admin/mock-user` — clear the mock-user cookie (logout shim).
 *
 * Kept as a placeholder for the AdminLayout "退出" button hookup once we
 * have a real auth flow. For now, the button is a no-op in the UI but this
 * route is exposed so manual smoke can verify the cookie expiry path.
 */
export async function DELETE(): Promise<NextResponse> {
  const res = NextResponse.json({ cleared: true });
  res.cookies.set(MOCK_USER_COOKIE, '', { path: '/', maxAge: 0 });
  return res;
}
