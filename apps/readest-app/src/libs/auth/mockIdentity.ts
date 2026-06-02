/**
 * Shared constants for the DEV-ONLY mock auth path.
 *
 * These values are agreed upon by BOTH the client (`MockAuthProvider`, which
 * persists them into localStorage) and the server (`verifySsoAccessToken` dev
 * short-circuit in `@/utils/access`, which recognises the fixed token and
 * returns this identity WITHOUT calling Sungrow `parseJwt`).
 *
 * ⚠️ DEV-ONLY. The server short-circuit is gated behind
 * `NODE_ENV !== 'production' && NEXT_PUBLIC_AUTH_PROVIDER === 'mock'`, so these
 * constants are inert in any production build — the token is just an ordinary
 * (invalid) string that Sungrow `parseJwt` will reject.
 */

/**
 * The fixed access token the mock provider stores under localStorage `token`
 * and sends as `Authorization: Bearer <MOCK_DEV_TOKEN>` to API routes. The
 * server dev short-circuit matches on this exact value.
 */
export const MOCK_DEV_TOKEN = 'mock-dev-token';

/**
 * The canonical data-ownership key for the mock user. ALL synced rows
 * (books / book_configs / book_notes) and `user_registry` entries are keyed on
 * this `userNo`, so it must stay a deterministic constant — that is what lets
 * the operator seed data for the mock user up-front.
 */
export const MOCK_USER_NO = 'mock-tester-001';

/** Display identity for the mock user (watermark / registry / PostHog). */
export const MOCK_USER_CODE = 'tester';

export const MOCK_LOCALE = 'zh_CN';
