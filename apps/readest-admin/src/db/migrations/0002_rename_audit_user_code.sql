-- P0-1 iSungrow SSO integration: align audit_log identity column with C-side
--
-- The C-side (apps/readest-app) ADR-3 standardised on iSungrow `userNo` as
-- the audit subject. The admin app originally wrote mock user codes
-- (`'admin'`, `'alice'`, `'bob'`) into `audit_log.user_code`. After SSO
-- lands, real `user_no` values (e.g. `'10041885'`) start landing in the
-- same column.
--
-- Rather than carry two columns or branch in the writer, we rename
-- `user_code` → `user_no` and backfill the existing mock rows with a
-- `'mock-'` prefix so they never collide with real iSungrow user numbers
-- (which are purely numeric strings).

ALTER TABLE "audit_log" RENAME COLUMN "user_code" TO "user_no";
--> statement-breakpoint
-- Backfill the legacy mock-user-code rows with a `mock-` prefix so they
-- can never be confused with a real numeric `userNo`. The regex matches
-- any row whose user_no doesn't already start with a digit — covers the
-- existing 'admin' / 'alice' / 'bob' rows plus any historical writes.
UPDATE "audit_log"
SET "user_no" = 'mock-' || "user_no"
WHERE "user_no" !~ '^[0-9]';
