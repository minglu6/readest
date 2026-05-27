import { NextResponse } from 'next/server';
import {
  buildSessionResponse,
  callParseJwt,
  callTokenEndpoint,
  validateSungrowEnv,
} from '@/libs/auth/sungrow-bff';
import { rejectIfNotAdminUser } from '@/libs/auth/admin-bff';

const isStringRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * `POST /api/auth/sungrow/exchange`
 *
 * Body: `{ code: string }` — the authorization code returned by iSungrow.
 *
 * Flow (per SSO doc §2.3 + §2.4):
 *  1. Validate env + body
 *  2. POST `/uaa/oauth/token?grant_type=authorization_code&...`
 *  3. GET  `/uaa/parseJwt` with the new access_token to discover identity
 *  4. Verify the SSO identity is present in local `admin_users`
 *  5. Return `{accessToken, refreshToken, expiresAt, identity}` to the browser
 *  6. Set the httpOnly `sso-refresh-token` cookie so refreshes can run
 *     without the browser keeping the long-lived secret in localStorage.
 *
 * `client_secret` is read from `SUNGROW_SSO_CLIENT_SECRET` and is never
 * echoed back in the response or logged.
 */
export async function POST(request: Request): Promise<Response> {
  const envResult = validateSungrowEnv();
  if (!envResult.ok) return envResult.response;
  const env = envResult.env;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'invalid_json' }, { status: 400 });
  }
  if (!isStringRecord(body)) {
    return NextResponse.json({ error: 'invalid_body' }, { status: 400 });
  }
  const code = body['code'];
  if (typeof code !== 'string' || code.trim().length === 0) {
    return NextResponse.json({ error: 'missing_code' }, { status: 400 });
  }

  const tokenParams = new URLSearchParams({
    grant_type: 'authorization_code',
    client_id: env.clientId,
    client_secret: env.clientSecret,
    code,
    redirect_uri: env.redirectUri,
  });
  const tokenResult = await callTokenEndpoint(env, tokenParams);
  if (!tokenResult.ok) {
    return NextResponse.json(
      { error: 'sso_upstream', detail: `token endpoint returned ${tokenResult.status}` },
      { status: 502 },
    );
  }

  const identity = await callParseJwt(env, tokenResult.tokens.access_token);
  if (!identity) {
    return NextResponse.json(
      { error: 'sso_upstream', detail: 'parseJwt returned malformed payload' },
      { status: 502 },
    );
  }
  const unauthorized = await rejectIfNotAdminUser(identity);
  if (unauthorized) return unauthorized;

  const payload = buildSessionResponse(tokenResult.tokens, identity);
  const response = NextResponse.json(payload, {
    headers: { 'Cache-Control': 'private, no-store' },
  });
  // Mirror the refresh token into an httpOnly cookie. The TTL aligns with the
  // access-token expiry (we re-issue both on every refresh anyway). If
  // expiresIn was missing from the upstream, fall back to 7d so the refresh
  // flow can still cycle the token.
  const refreshTtlSec = tokenResult.tokens.expires_in ?? 7 * 24 * 60 * 60;
  response.cookies.set('sso-refresh-token', tokenResult.tokens.refresh_token, {
    httpOnly: true,
    path: '/',
    sameSite: 'lax',
    maxAge: refreshTtlSec,
    secure: process.env['NODE_ENV'] === 'production',
  });
  return response;
}
