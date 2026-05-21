# readest-app Supabase migrations

This directory holds SQL migrations for the Supabase database that backs
readest-app sync (books, configs, notes, replicas) and the user registry
fan-out table.

## Filename convention

```
NNNN_<short_name>.sql
```

`NNNN` is a 4-digit zero-padded sequence number. When adding a new
migration, take `(highest existing) + 1`. Files run in numeric order; do
not edit a migration after it has been applied to any environment.

## How to apply (P1: manual)

P1 of the user-registry task does **not** wire these migrations into an
automated pipeline. Run them manually once per environment:

### Option A — Supabase console SQL Editor

1. Open the Supabase project dashboard.
2. SQL Editor → New query.
3. Paste the contents of the migration file (e.g. `0001_user_registry.sql`).
4. Run, verify the success notice.

### Option B — `supabase` CLI

```bash
# Requires `supabase` CLI installed + project linked.
supabase db push --include-all
```

(Or pipe a single file through `psql` with the project's connection
string from Supabase → Project Settings → Database → Connection string.)

## P1 expectations

The `0001_user_registry.sql` migration creates the `user_registry` table
that the new `POST /api/user/registry` endpoint upserts into. **Run this
once before testing the endpoint** — otherwise the upsert returns a 500
("relation user_registry does not exist") and the auto-trigger in
`useBooksSync` will log a self-report failure.

Verification:

```sql
SELECT user_no, user_code, departments, locale, last_seen_at
FROM user_registry
ORDER BY last_seen_at DESC
LIMIT 10;
```

After logging in once, you should see a row for your `userNo`.
