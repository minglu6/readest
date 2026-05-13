import { NextResponse } from 'next/server';
import {
  buildSessionResponse,
  callParseJwt,
  callTokenEndpoint,
  validateSungrowEnv,
} from '@/libs/auth/sungrow-bff';

const isStringRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * `POST /api/auth/sungrow/refresh`
 *
 * Body: `{ refreshToken: string }`.
 *
 * Flow (per SSO doc §2.5):
 *  1. POST `/uaa/oauth/token?grant_type=refresh_token&client_id&client_secret&refresh_token`
 *  2. Re-call `/uaa/parseJwt` so the frontend sees the latest `locale` etc.
 *  3. Return `{accessToken, refreshToken, expiresAt, identity}`
 *
 * If the upstream rejects the refresh token (4xx), respond 401 so the
 * frontend drops the user to the login page instead of looping the refresh.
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
  const refreshToken = body['refreshToken'];
  if (typeof refreshToken !== 'string' || refreshToken.trim().length === 0) {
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
    // SSO returned 4xx — refresh token is no longer valid. Tell the frontend
    // to treat the session as logged out (any 4xx becomes 401).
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

  return NextResponse.json(buildSessionResponse(tokenResult.tokens, identity), {
    headers: { 'Cache-Control': 'private, no-store' },
  });
}
