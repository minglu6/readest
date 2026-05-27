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
 * `POST /api/auth/sungrow/refresh`
 *
 * Body: `{ refreshToken?: string }`. If body is empty the route falls back
 * to the `sso-refresh-token` cookie (httpOnly mirror written by `/exchange`).
 *
 * Flow (per SSO doc §2.5):
 *  1. POST `/uaa/oauth/token?grant_type=refresh_token&...`
 *  2. Re-call `/uaa/parseJwt` so the frontend sees the latest claims
 *  3. Verify the refreshed SSO identity is still present in local `admin_users`
 *  4. Return `{accessToken, refreshToken, expiresAt, identity}` and rotate
 *     the `sso-refresh-token` cookie
 *
 * If the upstream rejects the refresh token (4xx), respond 401 so the
 * frontend drops the user to the login page instead of looping the refresh.
 */
export async function POST(request: Request): Promise<Response> {
  const envResult = validateSungrowEnv();
  if (!envResult.ok) return envResult.response;
  const env = envResult.env;

  let rawBody: unknown = {};
  try {
    rawBody = await request.json();
  } catch {
    // Body is optional — fall back to the cookie path.
  }
  // `isStringRecord` narrows `body` to `Record<string, unknown>` so the
  // bracketed read below is type-safe without an assertion.
  const body: Record<string, unknown> = isStringRecord(rawBody) ? rawBody : {};
  let refreshToken: string | undefined;
  const bodyRefreshToken = body['refreshToken'];
  if (typeof bodyRefreshToken === 'string' && bodyRefreshToken.trim().length > 0) {
    refreshToken = bodyRefreshToken.trim();
  } else {
    // Fall back to the cookie. Next.js Request#cookies isn't typed on the base
    // Request, but the NextRequest narrowing happens inside the App Router.
    // For simplicity we parse the Cookie header directly.
    const cookieHeader = request.headers.get('cookie');
    if (cookieHeader) {
      for (const part of cookieHeader.split(';')) {
        const eq = part.indexOf('=');
        if (eq < 0) continue;
        const k = part.slice(0, eq).trim();
        if (k !== 'sso-refresh-token') continue;
        refreshToken = decodeURIComponent(part.slice(eq + 1).trim());
        break;
      }
    }
  }
  if (!refreshToken) {
    return NextResponse.json({ error: 'missing_refresh_token' }, { status: 400 });
  }

  const tokenParams = new URLSearchParams({
    grant_type: 'refresh_token',
    client_id: env.clientId,
    client_secret: env.clientSecret,
    refresh_token: refreshToken,
  });
  const tokenResult = await callTokenEndpoint(env, tokenParams);
  if (!tokenResult.ok) {
    // SSO returned 4xx — refresh token is no longer valid.
    if (tokenResult.status >= 400 && tokenResult.status < 500) {
      return NextResponse.json({ error: 'refresh_rejected' }, { status: 401 });
    }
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
