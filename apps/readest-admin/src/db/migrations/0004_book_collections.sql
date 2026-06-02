-- Epic B (B1) — 书单/合集 (book collections) many-to-many data model.
--
-- Two tables back the admin-side curated reading lists:
--
--   - `book_collections`       — one row per 书单. `is_featured` flags a
--     collection as "精选"; the user-app surfaces those under "推荐书目"
--     once the B3 Supabase fan-out lands. `cover_key` (optional) is a MinIO
--     object key for a future collection cover. `owner_user_code` records
--     the admin who created it; `position` is a manual sort hint.
--
--   - `book_collection_items` — the many-to-many join between collections
--     and `books`. Composite PK `(collection_id, book_id)` makes membership
--     idempotent (a batch add never duplicates a pairing).
--
-- Cascade behaviour:
--   - Deleting a collection drops its items via
--     `collection_id -> book_collections.id ON DELETE CASCADE` (the books
--     themselves survive — only the membership rows go).
--   - Deleting a book drops its membership rows via
--     `book_id -> books.id ON DELETE CASCADE`.
--
-- Orthogonal to `book_metadata.category` (content classification) and
-- `book_metadata.departments` (access control) — collections do not replace
-- either; a book can sit in any number of collections independently.

CREATE TABLE IF NOT EXISTS "book_collections" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "name" text NOT NULL,
  "description" text,
  "is_featured" boolean NOT NULL DEFAULT false,
  "cover_key" text,
  "owner_user_code" text,
  "position" integer NOT NULL DEFAULT 0,
  "created_at" timestamp NOT NULL DEFAULT now(),
  "updated_at" timestamp NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "book_collection_items" (
  "collection_id" uuid NOT NULL REFERENCES "book_collections"("id") ON DELETE CASCADE,
  "book_id" uuid NOT NULL REFERENCES "books"("id") ON DELETE CASCADE,
  "position" integer NOT NULL DEFAULT 0,
  "created_at" timestamp NOT NULL DEFAULT now(),
  PRIMARY KEY ("collection_id", "book_id")
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "book_collection_items_collection_id_idx" ON "book_collection_items" ("collection_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "book_collection_items_book_id_idx" ON "book_collection_items" ("book_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "book_collections_is_featured_idx" ON "book_collections" ("is_featured");
