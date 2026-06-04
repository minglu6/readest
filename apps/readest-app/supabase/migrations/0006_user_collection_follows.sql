-- 0006_user_collection_follows.sql
--
-- Adds the `user_collection_follows` table that backs the user-side "收藏的书单"
-- (followed admin collections) feature (task `06-04-user-booklists`, slice 1).
--
-- Purpose
--   Admin-curated collections sync down to each user as per-book
--   `books.collections` memberships (jsonb, see 0002). The user-side discovery
--   surface lets a user *follow* a collection BY NAME so it gets pinned into a
--   dedicated "收藏的书单" rail across devices. Each row is one follow edge:
--   one user + one collection name.
--
-- Notes
--   * `user_id` is the canonical data-ownership key (matches `Identity.userNo`,
--     same column convention as books / reading_sessions / user_registry). It is
--     `text` (not a uuid / FK) because Sungrow SSO `userNo` is an opaque string
--     and this fork does NOT use Supabase auth.uid().
--   * `collection_name` is the collection's display name — the same join key the
--     client matches `books.collections[].name` against (collections are matched
--     by name, B4b sync convention). A follow is a NAME pointer: visibility still
--     derives from the user's own synced books, so a follow can never leak a
--     book the user wasn't already granted.
--   * Composite PRIMARY KEY (user_id, collection_name) makes follows idempotent
--     (re-follow = no-op upsert) and de-duplicated per user. The PK's leading
--     `user_id` prefix already indexes the "list my follows" query, so no extra
--     single-column index is needed.
--
-- The route writes via `SUPABASE_SERVICE_ROLE_KEY` (bypasses RLS), so we
-- intentionally do NOT add a row-level security policy — callers are
-- server-side only (parallels 0001_user_registry.sql / 0003_reading_sessions.sql
-- / the sync tables).

CREATE TABLE IF NOT EXISTS user_collection_follows (
  user_id         text        NOT NULL,
  collection_name text        NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, collection_name)
);
