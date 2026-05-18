# Admin UserSwitcher fallback bug: cookie not written on first selection

## Goal

Fix the P1-3a follow-up bug discovered during browser smoke: first-time visitors land on `/books` with no `mock-user` cookie, AdminLayout falls back to `currentUser='admin'`, and clicking the **admin** option in the UserSwitcher dropdown short-circuits via `if (next === currentUser) return;` — so the cookie is never written and the page keeps showing 未登录.

## Root cause

- `apps/readest-admin/src/components/UserSwitcher.tsx:86-89` — `handleSelect` early-returns when the clicked option equals the prop `currentUser`.
- `apps/readest-admin/src/components/AdminLayout.tsx:35-37` — `readCurrentUserCode()` returns `'admin'` when `resolveUserFromRequest` finds no header / no cookie. The fallback is sticky from the user's POV.

trellis-implement smoke tested with `curl -H X-Mock-User: alice`, never traversed the UI fallback path. trellis-check verified contracts but didn't browser-test first-visit.

## Decision

**Drop the early-return.** Always POST `/api/admin/mock-user` on selection. `Set-Cookie` is idempotent — selecting the already-active user re-writes the same cookie value and triggers `window.location.reload()` so the server re-renders with a real cookie. Cost is one extra network round-trip in the rare "click my own user" path, gain is the bug going away with one line of code.

Rejected alternative: thread a `hasRealCookie: boolean` from AdminLayout into UserSwitcher and only suppress early-return when fallback. More surface area, more state to keep in sync.

## Requirements

- `handleSelect` no longer short-circuits when `next === currentUser`.
- Regression test in `apps/readest-admin/src/__tests__/components/UserSwitcher.test.tsx`: clicking the option matching `currentUser` still fires `fetch('/api/admin/mock-user', ...)` and reloads.
- No other code paths changed.

## Acceptance Criteria

- [ ] Opening `http://localhost:3001/books` in a clean browser (no cookie) → click **admin** → `document.cookie` contains `mock-user=admin` → page renders book list (not 未登录).
- [ ] Existing UserSwitcher tests still pass.
- [ ] New regression test added and passing.
- [ ] `pnpm --filter @readest/readest-admin lint && test && build` all green.

## Out of Scope

- Visual indication of "fallback admin vs real cookie admin" (rejected alternative).
- Refactor of resolveUserFromRequest.
- Any change to `/api/admin/mock-user` route.

## Technical Notes

- `_meta.lua`-level concern is the auth contract documented in `libs/auth.ts` — unchanged.
- The `Set-Cookie` browser write happens inside the `POST` response; `window.location.reload()` after `res.ok` ensures server components observe the cookie on next render.
