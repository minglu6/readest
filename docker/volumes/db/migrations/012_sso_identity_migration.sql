-- Migration 012: SSO Identity migration — replace Supabase Auth as the
-- identity backend with Sungrow SSO Identity. Implements the DB changes
-- from PR2 of `.trellis/tasks/05-14-sso-identity-supabase-auth-sync-ai-stripe`.
--
-- This migration assumes a *fresh database*. Init scripts run once on
-- first boot of the docker-volume Postgres, in alphabetical order; the
-- base `schema.sql` plus migrations 001..011 have just been applied and
-- there is no production data to preserve. (The PRD's "Out of Scope"
-- explicitly states we accept no-data-migration semantics for this
-- internal project.) If you ever re-purpose this for a populated DB,
-- you MUST dump/transform/restore `user_id` data first — the
-- `ALTER COLUMN user_id TYPE text` casts uuid → text canonically, but
-- after this migration the column will hold Sungrow `userNo` strings
-- (e.g. '10041885') and no longer matches the old uuid values.
--
-- ADRs implemented:
--   ADR-1 (scope cull) — drops `book_shares`. `customers`, `subscriptions`,
--                         and `plans` are only defined in the upstream
--                         readest.supabase.co cloud schema and were never
--                         created in this self-host stack, so no DROP is
--                         needed for them.
--   ADR-2 (Supabase as DB only) — strips auth.users FKs and drops
--                                  every `auth.uid() = user_id` RLS policy.
--                                  RLS stays ENABLED so non-service-role
--                                  connections (anon, authenticated)
--                                  get default-deny; the API routes use
--                                  the service-role key which bypasses RLS.
--   ADR-3 (userNo as PK) — converts every `user_id uuid` column to `text`.
--   `crdt_merge_replica` RPC — re-defined with `p_user_id text`.
--   `replica_keys_*` RPCs   — re-defined to accept an explicit
--                              `p_user_id text` argument since `auth.uid()`
--                              returns NULL under the service role.

-- ---------------------------------------------------------------------
-- 1. Drop the table that PR2 culls entirely (book_shares).
--    CASCADE drops the FK from book_shares→auth.users plus all policies.
-- ---------------------------------------------------------------------
DROP TABLE IF EXISTS public.book_shares CASCADE;

-- ---------------------------------------------------------------------
-- 2. Drop every existing RLS policy on the business tables. Postgres
--    refuses to ALTER COLUMN TYPE on a column referenced by a policy
--    predicate (e.g. `auth.uid() = user_id`), so policies must be
--    dropped BEFORE the uuid→text conversion in step 4.
--
--    RLS remains ENABLED on each table — Postgres' default behaviour
--    when RLS is enabled and no policy matches is to deny — so any
--    anon/authenticated role that somehow hits these tables directly
--    gets nothing back. The application layer enforces ownership via
--    `scopeToUser(query, ctx)` (src/utils/supabaseAdmin.ts), and the
--    service-role connection used by every API route bypasses RLS.
-- ---------------------------------------------------------------------
DROP POLICY IF EXISTS select_books        ON public.books;
DROP POLICY IF EXISTS insert_books        ON public.books;
DROP POLICY IF EXISTS update_books        ON public.books;
DROP POLICY IF EXISTS delete_books        ON public.books;

DROP POLICY IF EXISTS select_book_configs ON public.book_configs;
DROP POLICY IF EXISTS insert_book_configs ON public.book_configs;
DROP POLICY IF EXISTS update_book_configs ON public.book_configs;
DROP POLICY IF EXISTS delete_book_configs ON public.book_configs;

DROP POLICY IF EXISTS select_book_notes   ON public.book_notes;
DROP POLICY IF EXISTS insert_book_notes   ON public.book_notes;
DROP POLICY IF EXISTS update_book_notes   ON public.book_notes;
DROP POLICY IF EXISTS delete_book_notes   ON public.book_notes;

DROP POLICY IF EXISTS files_insert        ON public.files;
DROP POLICY IF EXISTS files_select        ON public.files;
DROP POLICY IF EXISTS files_update        ON public.files;
DROP POLICY IF EXISTS files_delete        ON public.files;

-- Policies on tables that may be missing on older volumes (migrations 003+
-- never applied). DROP POLICY errors if the relation does not exist, so gate
-- on to_regclass before touching replicas / replica_keys.
DO $$
BEGIN
  IF to_regclass('public.replicas') IS NOT NULL THEN
    EXECUTE 'DROP POLICY IF EXISTS replicas_select ON public.replicas';
    EXECUTE 'DROP POLICY IF EXISTS replicas_insert ON public.replicas';
    EXECUTE 'DROP POLICY IF EXISTS replicas_update ON public.replicas';
    EXECUTE 'DROP POLICY IF EXISTS replicas_delete ON public.replicas';
  END IF;
  IF to_regclass('public.replica_keys') IS NOT NULL THEN
    EXECUTE 'DROP POLICY IF EXISTS replica_keys_select ON public.replica_keys';
    EXECUTE 'DROP POLICY IF EXISTS replica_keys_insert ON public.replica_keys';
    EXECUTE 'DROP POLICY IF EXISTS replica_keys_update ON public.replica_keys';
    EXECUTE 'DROP POLICY IF EXISTS replica_keys_delete ON public.replica_keys';
  END IF;
END $$;

-- ---------------------------------------------------------------------
-- 3. Drop the foreign keys that pointed at auth.users(id).
--    The Sungrow user is never registered in gotrue's auth.users, so
--    these FKs would block every insert. They were created by
--    schema.sql (books, book_configs, book_notes, files) and migration
--    003 (replicas, replica_keys). FK dependencies on user_id must
--    also be removed before the uuid→text conversion in step 4.
-- ---------------------------------------------------------------------
ALTER TABLE public.books        DROP CONSTRAINT IF EXISTS books_user_id_fkey;
ALTER TABLE public.book_configs DROP CONSTRAINT IF EXISTS book_configs_user_id_fkey;
ALTER TABLE public.book_notes   DROP CONSTRAINT IF EXISTS book_notes_user_id_fkey;
ALTER TABLE public.files        DROP CONSTRAINT IF EXISTS files_user_id_fkey;
DO $$
BEGIN
  IF to_regclass('public.replicas') IS NOT NULL THEN
    EXECUTE 'ALTER TABLE public.replicas DROP CONSTRAINT IF EXISTS replicas_user_id_fkey';
  END IF;
  IF to_regclass('public.replica_keys') IS NOT NULL THEN
    EXECUTE 'ALTER TABLE public.replica_keys DROP CONSTRAINT IF EXISTS replica_keys_user_id_fkey';
  END IF;
END $$;

-- ---------------------------------------------------------------------
-- 4. Change every business-table user_id column from uuid → text.
--    Postgres lets us alter the column type even when it's part of a
--    primary key, as long as we provide a USING expression. The cast
--    uuid::text is lossless. PKs/indexes are automatically rebuilt.
-- ---------------------------------------------------------------------
ALTER TABLE public.books        ALTER COLUMN user_id TYPE text USING user_id::text;
ALTER TABLE public.book_configs ALTER COLUMN user_id TYPE text USING user_id::text;
ALTER TABLE public.book_notes   ALTER COLUMN user_id TYPE text USING user_id::text;
ALTER TABLE public.files        ALTER COLUMN user_id TYPE text USING user_id::text;
DO $$
BEGIN
  IF to_regclass('public.replicas') IS NOT NULL THEN
    EXECUTE 'ALTER TABLE public.replicas ALTER COLUMN user_id TYPE text USING user_id::text';
  END IF;
  IF to_regclass('public.replica_keys') IS NOT NULL THEN
    EXECUTE 'ALTER TABLE public.replica_keys ALTER COLUMN user_id TYPE text USING user_id::text';
  END IF;
END $$;

-- ---------------------------------------------------------------------
-- 5. Rewrite the CRDT merge RPC with `p_user_id text`. The body is
--    identical to migration 005; only the signature changes. Drop the
--    old uuid-signature function so Postgres doesn't keep both around.
-- ---------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.crdt_merge_replica(uuid, text, text, jsonb, jsonb, text, text, text, integer);

CREATE OR REPLACE FUNCTION public.crdt_merge_replica(
  p_user_id text,
  p_kind text,
  p_replica_id text,
  p_fields_jsonb jsonb,
  p_manifest_jsonb jsonb,
  p_deleted_at_ts text,
  p_reincarnation text,
  p_updated_at_ts text,
  p_schema_version integer
) RETURNS public.replicas
LANGUAGE plpgsql
AS $$
DECLARE
  result public.replicas;
BEGIN
  INSERT INTO public.replicas AS r (
    user_id, kind, replica_id,
    fields_jsonb, manifest_jsonb, deleted_at_ts,
    reincarnation, updated_at_ts, schema_version
  ) VALUES (
    p_user_id, p_kind, p_replica_id,
    COALESCE(p_fields_jsonb, '{}'::jsonb),
    p_manifest_jsonb, p_deleted_at_ts,
    p_reincarnation, p_updated_at_ts, p_schema_version
  )
  ON CONFLICT (user_id, kind, replica_id) DO UPDATE SET
    fields_jsonb   = public.crdt_merge_fields(r.fields_jsonb, EXCLUDED.fields_jsonb),
    deleted_at_ts  = public.hlc_max(r.deleted_at_ts, EXCLUDED.deleted_at_ts),
    reincarnation  = CASE
                       WHEN r.reincarnation IS NULL AND EXCLUDED.reincarnation IS NULL
                         THEN NULL
                       WHEN r.reincarnation IS NOT NULL AND EXCLUDED.reincarnation IS NULL
                         THEN CASE
                                WHEN public.hlc_max(r.deleted_at_ts, EXCLUDED.deleted_at_ts) IS NULL
                                  OR r.updated_at_ts > public.hlc_max(r.deleted_at_ts, EXCLUDED.deleted_at_ts)
                                  THEN r.reincarnation
                                ELSE NULL
                              END
                       WHEN r.reincarnation IS NULL AND EXCLUDED.reincarnation IS NOT NULL
                         THEN CASE
                                WHEN public.hlc_max(r.deleted_at_ts, EXCLUDED.deleted_at_ts) IS NULL
                                  OR EXCLUDED.updated_at_ts > public.hlc_max(r.deleted_at_ts, EXCLUDED.deleted_at_ts)
                                  THEN EXCLUDED.reincarnation
                                ELSE NULL
                              END
                       WHEN EXCLUDED.updated_at_ts > r.updated_at_ts
                         THEN CASE
                                WHEN public.hlc_max(r.deleted_at_ts, EXCLUDED.deleted_at_ts) IS NULL
                                  OR EXCLUDED.updated_at_ts > public.hlc_max(r.deleted_at_ts, EXCLUDED.deleted_at_ts)
                                  THEN EXCLUDED.reincarnation
                                ELSE NULL
                              END
                       ELSE CASE
                              WHEN public.hlc_max(r.deleted_at_ts, EXCLUDED.deleted_at_ts) IS NULL
                                OR r.updated_at_ts > public.hlc_max(r.deleted_at_ts, EXCLUDED.deleted_at_ts)
                                THEN r.reincarnation
                              ELSE NULL
                            END
                     END,
    manifest_jsonb = CASE
                       WHEN EXCLUDED.manifest_jsonb IS NULL
                         THEN r.manifest_jsonb
                       WHEN r.manifest_jsonb IS NULL
                         THEN EXCLUDED.manifest_jsonb
                       WHEN EXCLUDED.updated_at_ts > r.updated_at_ts
                         THEN EXCLUDED.manifest_jsonb
                       ELSE r.manifest_jsonb
                     END,
    schema_version = GREATEST(r.schema_version, EXCLUDED.schema_version),
    updated_at_ts  = public.hlc_max(
                       public.hlc_max(r.updated_at_ts, EXCLUDED.updated_at_ts),
                       public.crdt_compute_updated_at(
                         public.crdt_merge_fields(r.fields_jsonb, EXCLUDED.fields_jsonb),
                         public.hlc_max(r.deleted_at_ts, EXCLUDED.deleted_at_ts)
                       )
                     ),
    modified_at    = now()
  RETURNING * INTO result;
  RETURN result;
END;
$$;

GRANT EXECUTE ON FUNCTION public.crdt_merge_replica(text, text, text, jsonb, jsonb, text, text, text, integer)
  TO authenticated, service_role;

-- ---------------------------------------------------------------------
-- 6. Rewrite the replica_keys_* RPCs. The originals (migrations 008
--    and 010) call `auth.uid()` to derive the user id, which is fine
--    under a Supabase-authenticated JWT but returns NULL under the
--    service role connection used by every API route after PR2. Switch
--    to an explicit `p_user_id text` argument so the API route threads
--    the Sungrow userNo through.
-- ---------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.replica_keys_create(text);
DROP FUNCTION IF EXISTS public.replica_keys_list();
DROP FUNCTION IF EXISTS public.replica_keys_forget();

CREATE OR REPLACE FUNCTION public.replica_keys_create(p_user_id text, p_alg text)
RETURNS TABLE(salt_id text, alg text, salt_b64 text, created_at timestamptz)
LANGUAGE plpgsql
SECURITY INVOKER
AS $$
DECLARE
  v_salt_id text := gen_random_uuid()::text;
  v_salt bytea := extensions.gen_random_bytes(32);
BEGIN
  IF p_user_id IS NULL OR length(p_user_id) = 0 THEN
    RAISE EXCEPTION 'replica_keys_create called without a user id' USING ERRCODE = '22023';
  END IF;
  IF p_alg <> 'pbkdf2-600k-sha256' THEN
    RAISE EXCEPTION 'Unsupported alg: %', p_alg USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.replica_keys (user_id, salt_id, alg, salt)
  VALUES (p_user_id, v_salt_id, p_alg, v_salt);
  RETURN QUERY
    SELECT v_salt_id, p_alg, encode(v_salt, 'base64'), now();
END;
$$;

CREATE OR REPLACE FUNCTION public.replica_keys_list(p_user_id text)
RETURNS TABLE(salt_id text, alg text, salt_b64 text, created_at timestamptz)
LANGUAGE sql
SECURITY INVOKER
STABLE
AS $$
  SELECT salt_id, alg, encode(salt, 'base64') AS salt_b64, created_at
  FROM public.replica_keys
  WHERE user_id = p_user_id
  ORDER BY created_at DESC;
$$;

CREATE OR REPLACE FUNCTION public.replica_keys_forget(p_user_id text)
RETURNS void
LANGUAGE plpgsql
SECURITY INVOKER
AS $$
BEGIN
  IF p_user_id IS NULL OR length(p_user_id) = 0 THEN
    RAISE EXCEPTION 'replica_keys_forget called without a user id' USING ERRCODE = '22023';
  END IF;

  UPDATE public.replicas r
  SET fields_jsonb = (
    SELECT COALESCE(jsonb_object_agg(key, value), '{}'::jsonb)
    FROM jsonb_each(r.fields_jsonb)
    WHERE NOT (
      jsonb_typeof(value -> 'v') = 'object'
      AND value -> 'v' ? 'alg'
    )
  )
  WHERE r.user_id = p_user_id
    AND EXISTS (
      SELECT 1 FROM jsonb_each(r.fields_jsonb) e
      WHERE jsonb_typeof(e.value -> 'v') = 'object'
        AND e.value -> 'v' ? 'alg'
    );

  DELETE FROM public.replica_keys WHERE user_id = p_user_id;
END;
$$;

GRANT EXECUTE ON FUNCTION public.replica_keys_create(text, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.replica_keys_list(text)         TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.replica_keys_forget(text)       TO authenticated, service_role;

-- ---------------------------------------------------------------------
-- 7. Grant the service role read/write access to all business tables.
--    The default `authenticated` grants from schema.sql still exist
--    but are unused after PR2 (no anon/authenticated JWT in play);
--    keep them so the schema stays compatible with a future migration
--    that mints Supabase JWTs from the Identity if we ever want RLS
--    again.
-- ---------------------------------------------------------------------
GRANT ALL ON public.books        TO service_role;
GRANT ALL ON public.book_configs TO service_role;
GRANT ALL ON public.book_notes   TO service_role;
GRANT ALL ON public.files        TO service_role;
GRANT ALL ON public.replicas     TO service_role;
GRANT ALL ON public.replica_keys TO service_role;
