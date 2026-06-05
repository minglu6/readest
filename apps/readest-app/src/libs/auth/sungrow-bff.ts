import { NextResponse } from 'next/server';

/**
 * Shared helpers for the Sungrow SSO BFF routes (exchange / refresh).
 *
 * SSO doc references:
 *  §2.3 `POST /uaa/oauth/token`  — exchange code → tokens
 *  §2.4 `GET  /uaa/parseJwt`     — parse access_token → {userCode, userNo, locale}
 *  §2.5 `POST /uaa/oauth/token`  — refresh_token grant
 *
 * Security invariants:
 *  - `client_secret` is read from `SUNGROW_SSO_CLIENT_SECRET` (no NEXT_PUBLIC_)
 *    and never appears in responses or logs.
 *  - Errors are normalised to `{error: 'sso_misconfigured'|'sso_upstream'|...}`
 *    so the frontend never sees raw upstream messages that might leak secrets.
 */

export interface SungrowEnv {
  baseUrl: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
}

export type SungrowEnvResult =
  | { ok: true; env: SungrowEnv }
  | { ok: false; response: NextResponse };

/**
 * Validate that all four server-side env vars are present. Returns either the
 * parsed env or a ready-to-send 500 `sso_misconfigured` response.
 *
 * `SUNGROW_SSO_REDIRECT_URI` falls back to `NEXT_PUBLIC_SUNGROW_SSO_REDIRECT_URI`
 * because the redirect URI must match the value used during the authorize
 * redirect on the frontend — keeping a single source of truth via the public
 * env is convenient when running locally with one env file.
 */
export const validateSungrowEnv = (): SungrowEnvResult => {
  const baseUrl = process.env['SUNGROW_SSO_BASE_URL'];
  const clientId = process.env['SUNGROW_SSO_CLIENT_ID'];
  const clientSecret = process.env['SUNGROW_SSO_CLIENT_SECRET'];
  const redirectUri =
    process.env['SUNGROW_SSO_REDIRECT_URI'] ?? process.env['NEXT_PUBLIC_SUNGROW_SSO_REDIRECT_URI'];
  if (!baseUrl || !clientId || !clientSecret || !redirectUri) {
    return {
      ok: false,
      response: NextResponse.json({ error: 'sso_misconfigured' }, { status: 500 }),
    };
  }
  return {
    ok: true,
    env: {
      baseUrl: baseUrl.replace(/\/+$/, ''),
      clientId,
      clientSecret,
      redirectUri,
    },
  };
};

export interface SungrowTokenResponse {
  access_token: string;
  refresh_token: string;
  expires_in?: number;
}

export interface SungrowJwtResponse {
  userCode: string;
  userNo: string;
  locale: string;
  /**
   * Chinese display name — iSungrow's top-level `username` field (e.g. "卢明").
   * Optional: some identities may omit it, so the display layer falls back to
   * `userCode` when it is absent.
   */
  username?: string;
}

const isStringRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isString = (value: unknown): value is string => typeof value === 'string';

const isNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

export const parseTokenResponse = (raw: unknown): SungrowTokenResponse | null => {
  if (!isStringRecord(raw)) return null;
  const { access_token, refresh_token, expires_in } = raw;
  if (!isString(access_token) || !isString(refresh_token)) return null;
  return {
    access_token,
    refresh_token,
    expires_in: isNumber(expires_in) ? expires_in : undefined,
  };
};

export const parseJwtResponse = (raw: unknown): SungrowJwtResponse | null => {
  if (!isStringRecord(raw)) return null;
  const { userCode, userNo, locale } = raw;
  if (!isString(userCode) || !isString(userNo) || !isString(locale)) return null;
  // iSungrow carries the Chinese display name in the top-level `username` field
  // (verified against the test SSO parseJwt response). Keep it optional so a
  // missing/blank name degrades to a userCode fallback at the display layer.
  const username =
    isString(raw['username']) && raw['username'].length > 0 ? raw['username'] : undefined;
  return { userCode, userNo, locale, username };
};

/**
 * POST to `/uaa/oauth/token`. The SSO doc shows both a query-string variant
 * (params in the URL) and a form-body variant; the doc's worked examples use
 * the URL-param form. We send the params on the URL and no body to stay aligned
 * with the doc. If we later observe rejection we can flip to a form body
 * without changing the call site.
 *
 * TODO(SSO-prod): once we can hit the production endpoint, confirm whether
 *                  query-string or form-body is the canonical shape, and drop
 *                  the other.
 */
export const callTokenEndpoint = async (
  env: SungrowEnv,
  params: URLSearchParams,
): Promise<{ ok: true; tokens: SungrowTokenResponse } | { ok: false; status: number }> => {
  const url = `${env.baseUrl}/uaa/oauth/token?${params.toString()}`;
  let response: Response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: { Accept: 'application/json' },
    });
  } catch (err) {
    console.error(
      '[sungrow-bff] token endpoint network error',
      err instanceof Error ? err.message : err,
    );
    return { ok: false, status: 502 };
  }
  if (!response.ok) {
    console.error('[sungrow-bff] token endpoint returned', response.status);
    return { ok: false, status: response.status };
  }
  let raw: unknown;
  try {
    raw = await response.json();
  } catch (err) {
    console.error(
      '[sungrow-bff] token endpoint returned non-JSON',
      err instanceof Error ? err.message : err,
    );
    return { ok: false, status: 502 };
  }
  // Detect iSungrow's HTTP 200 + business-error envelope:
  //   { code: 'error', message: '...', requestid: '...' }
  // Without this log the caller sees only an opaque `502` and has to instrument
  // the call site to find out what the upstream actually said.
  if (
    isStringRecord(raw) &&
    isString(raw['code']) &&
    raw['code'] !== 'success' &&
    isString(raw['message'])
  ) {
    console.warn('[sungrow-bff] token endpoint upstream business error', {
      code: raw['code'],
      message: raw['message'],
      requestid: raw['requestid'],
    });
    return { ok: false, status: 502 };
  }
  const tokens = parseTokenResponse(raw);
  if (!tokens) {
    console.warn('[sungrow-bff] token endpoint returned 200 but body lacked expected fields', {
      topLevelKeys: isStringRecord(raw) ? Object.keys(raw) : [],
    });
    return { ok: false, status: 502 };
  }
  return { ok: true, tokens };
};

/**
 * GET `/uaa/parseJwt` with `Authorization: Bearer <access_token>`.
 * Returns the user identity claims (`userCode`, `userNo`, `locale`).
 */
export const callParseJwt = async (
  env: SungrowEnv,
  accessToken: string,
): Promise<SungrowJwtResponse | null> => {
  let response: Response;
  try {
    response = await fetch(`${env.baseUrl}/uaa/parseJwt`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: 'application/json',
      },
    });
  } catch (err) {
    console.error('[sungrow-bff] parseJwt network error', err instanceof Error ? err.message : err);
    return null;
  }
  if (!response.ok) {
    console.error('[sungrow-bff] parseJwt returned', response.status);
    return null;
  }
  let raw: unknown;
  try {
    raw = await response.json();
  } catch (err) {
    console.error(
      '[sungrow-bff] parseJwt returned non-JSON',
      err instanceof Error ? err.message : err,
    );
    return null;
  }
  // Detect iSungrow's HTTP 200 + business-error envelope:
  //   { code: 'error', message: '此token已过期!', requestid: '...' }
  // (it tells us *why* parsing will fail; without this log the caller sees
  // only an opaque `null` from `parseJwtResponse` and has to instrument
  // the call site to find out what the upstream actually said).
  if (
    isStringRecord(raw) &&
    isString(raw['code']) &&
    raw['code'] !== 'success' &&
    isString(raw['message'])
  ) {
    console.warn('[sungrow-bff] parseJwt upstream business error', {
      code: raw['code'],
      message: raw['message'],
      requestid: raw['requestid'],
    });
    return null;
  }
  const parsed = parseJwtResponse(raw);
  if (!parsed) {
    console.warn('[sungrow-bff] parseJwt returned 200 but body lacked {userCode, userNo, locale}', {
      topLevelKeys: isStringRecord(raw) ? Object.keys(raw) : [],
    });
  }
  return parsed;
};

export interface SungrowSessionPayload {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
  identity: {
    userCode: string;
    userNo: string;
    locale: string;
    id: string;
    username?: string;
  };
}

/**
 * Compose the response shape returned by both `/exchange` and `/refresh`.
 * Keeps the field names aligned with `parseBffSession` on the frontend.
 */
export const buildSessionResponse = (
  tokens: SungrowTokenResponse,
  identity: SungrowJwtResponse,
): SungrowSessionPayload => {
  const expiresInMs = tokens.expires_in ? tokens.expires_in * 1000 : 0;
  return {
    accessToken: tokens.access_token,
    refreshToken: tokens.refresh_token,
    expiresAt: expiresInMs ? Date.now() + expiresInMs : 0,
    identity: {
      userCode: identity.userCode,
      userNo: identity.userNo,
      locale: identity.locale,
      id: identity.userCode,
      username: identity.username,
    },
  };
};
