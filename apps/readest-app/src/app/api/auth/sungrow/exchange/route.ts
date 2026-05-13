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
 * `POST /api/auth/sungrow/exchange`
 *
 * Body: `{ code: string }` — the authorization code returned by iSungrow after
 *        the user finishes login at `/uaa/oauth/authorize`.
 *
 * Flow (per SSO doc §2.3 + §2.4):
 *  1. Validate env + body
 *  2. POST `/uaa/oauth/token?grant_type=authorization_code&code&client_id&client_secret&redirect_uri`
 *  3. GET  `/uaa/parseJwt` with the new access_token to discover userCode/userNo/locale
 *  4. Return `{accessToken, refreshToken, expiresAt, identity}` to the browser
 *
 * `client_secret` is read from `SUNGROW_SSO_CLIENT_SECRET` and is never echoed
 * back in the response or logged.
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

  return NextResponse.json(buildSessionResponse(tokenResult.tokens, identity), {
    headers: { 'Cache-Control': 'private, no-store' },
  });
}
