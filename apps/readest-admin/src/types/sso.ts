/**
 * iSungrow SSO authentication types — admin app subset.
 *
 * The shape mirrors `apps/readest-app/src/types/auth.ts` so the
 * `SungrowSSOProvider` + `sungrow-bff` code can be ported verbatim. The
 * admin app does not need the `AuthProvider` factory abstraction (Sungrow
 * is the only provider, no mock/dev branches) — we just expose `Identity`,
 * `TokenBundle`, and `AuthSession` for the BFF / provider code to consume.
 */

export interface Identity {
  userCode: string;
  userNo: string;
  locale: string;
  id: string;
  /** Chinese display name from iSungrow SSO (`username`, e.g. "卢明"). */
  username?: string;
}

export interface TokenBundle {
  accessToken: string;
  refreshToken: string;
  /** Epoch ms; 0 means "unknown" (the SSO didn't return `expires_in`). */
  expiresAt: number;
}

export interface AuthSession {
  identity: Identity;
  tokens: TokenBundle;
}
