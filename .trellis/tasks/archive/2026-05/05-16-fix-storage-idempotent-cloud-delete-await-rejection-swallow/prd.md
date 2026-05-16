# fix(storage): idempotent cloud delete + await rejection swallow

## Goal

Delete-book flow surfaces a console error "File not found" in Next.js dev
overlay whenever the cover (or any other previously-unuploaded file) is
not present server-side. Root causes:

1. **Client (`apps/readest-app/src/services/cloudService.ts:49`)** — calls
   `deleteCloudFile(cfp)` without `await` inside a `try/catch`. The
   synchronous `try` returns before the Promise rejects, so the rejection
   becomes unhandled and `fetchWithAuth` already logged
   `console.error('Error:', 'File not found')` before that. Result: error
   bubbles to dev overlay even though the caller intends best-effort.
2. **Server (`apps/readest-app/src/pages/api/storage/delete.ts:42`)** —
   returns `404 File not found` when the `files` row doesn't exist for
   `(user_id, file_key)`. That's not really an error for a delete: S3
   `DeleteObject` is idempotent. Books with no separate cover file (very
   common for PDF imports) trigger this on every delete.

Fix: make delete idempotent end-to-end so genuinely-already-gone files no
longer error.

## What I already know

- `cloudService.deleteBook` (`apps/readest-app/src/services/cloudService.ts:21-56`) loops
  over `[remoteBookFilename, coverFilename]` and tries to delete both.
  Cover often was never uploaded (only uploaded if `coverExist` in
  `uploadBook` at line 155-175).
- `deleteFile` in `apps/readest-app/src/libs/storage.ts:221-236` throws
  `'File deletion failed'` after `console.error`; `fetchWithAuth` in
  `apps/readest-app/src/utils/fetch.ts:13-32` already does
  `console.error('Error:', errorData.error || response.statusText)`
  before throwing.
- Existing CRUD tests live in
  `apps/readest-app/src/__tests__/services/cloud-service.test.ts`;
  upload/delete route tests in
  `apps/readest-app/src/__tests__/pages/api/storage/*.test.ts`
  (if present) — verify pattern.

## Requirements

- Server `DELETE /api/storage/delete`: when the `files` row does not
  exist for `(user_id, file_key)`, return `200 { message: 'File already
absent' }` instead of `404`. The S3 `deleteObject` call should NOT be
  issued in that branch (nothing to delete). Authorization branch
  (file exists but belongs to another user) keeps returning `403`.
- Client `cloudService.deleteBook`: `await deleteCloudFile(cfp)` inside
  the existing try/catch so rejections are caught (defense in depth even
  after the server change). Keep best-effort semantics — log only.
- No change to upload/list/download/purge routes.

## Acceptance Criteria

- [ ] Deleting a book whose cover was never uploaded produces no
      `console.error` and no dev-overlay error (manual: Chrome MCP).
- [ ] `DELETE /api/storage/delete?fileKey=<nonexistent>` returns `200`
      with `{ message: ... }`, not `404`.
- [ ] `DELETE /api/storage/delete?fileKey=<exists-but-other-user>` still
      returns `403`.
- [ ] `DELETE /api/storage/delete?fileKey=<exists>` still deletes both
      the S3 object and the DB row, returns `200`.
- [ ] Unit test: failing-then-passing test for the missing-record →
      `200` server behavior added in a new
      `apps/readest-app/src/__tests__/app/api/storage-delete.test.ts` (parallels
      the existing `storage-upload.test.ts` mocking pattern).
- [ ] Unit test: `cloud-service.test.ts:194` ("does not throw when
      cloud delete fails") is changed from synchronous `throw` to
      `mockRejectedValue(new Error('network error'))`. This will fail before
      the `await` fix (rejection escapes try/catch), pass after.
- [ ] `pnpm lint` + `pnpm test` green.

## Definition of Done

- Tests added/updated (vitest, test-first).
- `pnpm lint` (Biome + tsgo) and `pnpm test` green.
- Manually verified via Chrome MCP on local dev: delete a freshly
  imported PDF whose cover never uploaded → no console error, book
  vanishes from library.

## Technical Approach

**Server change** — in `apps/readest-app/src/pages/api/storage/delete.ts`:

```ts
if (fileError || !fileRecord) {
  // Idempotent: nothing to delete is success, not an error.
  return res.status(200).json({ message: 'File already absent' });
}
```

**Client change** — in `apps/readest-app/src/services/cloudService.ts`:

```ts
for (const fp of fps) {
  const cfp = `${CLOUD_BOOKS_SUBDIR}/${fp}`;
  try {
    await deleteCloudFile(cfp); // add await
  } catch (error) {
    console.log('Failed to delete uploaded file:', error);
  }
}
```

## Decision (ADR-lite)

**Context**: Cover files are often not present server-side (PDFs without
embedded covers, books uploaded before cover-extraction landed, SSO
migration leftovers where `user_id` types changed). The previous behavior
turned a benign "nothing to delete" into a 404 + uncaught rejection.

**Decision**: Make delete idempotent at the API layer (the canonical S3
semantic) AND fix the missing `await` in the client so even non-404
failures (S3 transient, network) are quietly logged instead of surfaced
as red console noise.

**Consequences**:

- Pro: matches S3 semantics; UI never lies about "delete failed" for a
  successful local delete.
- Pro: client is robust to any future delete-route changes.
- Con: server can no longer use 404 as a signal that "this fileKey was
  bogus" — but no caller relies on that distinction today.

## Out of Scope

- Reconciling pre-SSO `user_id` UUID-string rows with current `userNo`
  (separate migration concern — track in [[sso-identity]]).
- Changing upload/list/download/purge semantics.
- Auditing other 404-as-error patterns elsewhere in the API.

## Technical Notes

- Affected files:
  - `apps/readest-app/src/pages/api/storage/delete.ts` (server)
  - `apps/readest-app/src/services/cloudService.ts:49` (client await)
  - tests in `apps/readest-app/src/__tests__/...` (TBD on
    discovery — verify which test file covers the delete route).
- Constraints: tsgo strict mode (no `any`), test-first rule, see
  `apps/readest-app/.claude/rules/`.
