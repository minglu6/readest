import { NextResponse } from 'next/server';

/**
 * `POST /api/auth/sungrow/logout`
 *
 * Clears the SSO cookie pair set by `/exchange` and `/refresh`:
 *
 * - `sso-access-token`   non-httpOnly mirror (also writable from JS, but
 *                         clearing it from the server end ensures consistency)
 * - `sso-refresh-token`  httpOnly — ONLY clearable from the server
 * - `sso-user`           non-httpOnly identity mirror
 *
 * Returns 204 on success. Idempotent: clearing absent cookies is a no-op.
 */
export async function POST(): Promise<Response> {
  const response = new NextResponse(null, { status: 204 });
  for (const name of ['sso-access-token', 'sso-refresh-token', 'sso-user']) {
    response.cookies.set(name, '', {
      httpOnly: name === 'sso-refresh-token',
      path: '/',
      sameSite: 'lax',
      maxAge: 0,
      secure: process.env['NODE_ENV'] === 'production',
    });
  }
  return response;
}
