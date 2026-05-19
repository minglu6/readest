-- P0-1 iSungrow SSO integration: admin_users table
--
-- Stores the local enterprise-admin roster (user codes + departments + max
-- secrecy + role). The PRD (Q2 decision) chooses a LOCAL table instead of
-- consuming iSungrow role claims so the admin perimeter is fully decoupled
-- from the IdP — adding a new admin is a SQL UPDATE, removing one is a SQL
-- DELETE, no IAM ticket.
--
-- Identity model:
--   - `user_code`  PK (e.g. 'lightmanlu') — iSungrow human-friendly handle.
--   - `user_no`    UNIQUE, the iSungrow machine PK (ADR-3, matches C-side).
--                  Audit rows reference user_no (not user_code) so audit
--                  trails survive a user_code rename upstream.
--
-- Seed: lightmanlu (userNo 10041885) as the bootstrap super admin (the
-- engineer running this migration). The application has no admin-management
-- UI yet — adding a second super admin is a manual INSERT in P0-1.

CREATE TABLE IF NOT EXISTS "admin_users" (
  "user_code" text PRIMARY KEY,
  "user_no" text NOT NULL UNIQUE,
  "role" text NOT NULL,
  "departments" text[],
  "max_secrecy" integer NOT NULL DEFAULT 0,
  "created_at" timestamp NOT NULL DEFAULT now(),
  "created_by" text
);
--> statement-breakpoint
INSERT INTO "admin_users" ("user_code", "user_no", "role", "departments", "max_secrecy", "created_by")
VALUES ('lightmanlu', '10041885', 'super_admin', ARRAY['*'], 3, 'self-seed')
ON CONFLICT ("user_code") DO NOTHING;
