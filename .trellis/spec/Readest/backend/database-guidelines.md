# Database Guidelines (Rust backend)

Readest's backend stores **local user data** (settings, sync metadata, offline-only state) in **SQLite via Turso embedded**, exposed through the custom `tauri-plugin-turso` plugin.

Cloud-side data (cross-device sync, accounts, replicas) lives in **Supabase Postgres** and is accessed exclusively from the Next.js BFF (`apps/readest-app/src/app/api/`), not from this Rust crate.

---

## Where the database lives

| Storage                                 | Owner                                | Accessed from                        | Used for                              |
| --------------------------------------- | ------------------------------------ | ------------------------------------ | ------------------------------------- |
| **Turso (SQLite) embedded**             | `tauri-plugin-turso` (custom plugin) | Rust + JS (via Tauri command bridge) | Local user state, offline-first reads |
| **Supabase Postgres**                   | Next.js BFF                          | TS only (`@supabase/supabase-js`)    | Cross-device sync, accounts           |
| **Filesystem** (books, covers, configs) | Tauri `fs` plugin + `fs_scope`       | Both, with scoped paths              | Document storage                      |

Don't mix layers. The Rust crate must not talk to Supabase directly; the BFF must not touch the embedded SQLite.

---

## Accessing Turso from Rust

The plugin exposes an async client. Use it via the standard pattern:

1. Acquire a handle from the plugin state.
2. Build a parameterized query — **never string-concatenate user input**.
3. Map rows to typed structs via `serde`.

```rust
let db = app.state::<TursoState>();
let rows = db
    .query("SELECT id, name, last_opened FROM books WHERE user_id = ?", &[user_id])
    .await?;
```

(See `src-tauri/plugins/tauri-plugin-turso/src/` for the actual API surface — pattern above is illustrative.)

---

## Schema migrations

Turso schema migrations live alongside the plugin code. Conventions:

- **One migration per schema change**, numbered (`001_init.sql`, `002_add_books_index.sql`, etc.).
- **Forward-only** — no down migrations. Roll forward, never backward.
- **Tested via integration test** in the plugin's `tests/` folder.

---

## Hard rules

1. **Parameterized queries only.** Concatenation is a SQL-injection bug waiting to happen, even for "trusted" data.
2. **No N+1.** Batch reads with `IN (?, ?, ?)` or `JOIN`. Profile the query before merging if it's on a hot path.
3. **Schema changes go through migration files**, not ad-hoc DDL in code.
4. **Backups before destructive migrations** — the user's local data is their reading history. Lost rows are visible bugs.

---

## What does NOT belong in the embedded DB

- **Anything that needs to sync across devices.** That's Supabase territory.
- **Large binary blobs.** Books, covers, audio go to filesystem with scoped paths.
- **Caches that can be rebuilt cheaply.** Use memory or filesystem temp dir.

---

## Testing database code

- **Unit tests** mock the Turso client when testing pure query construction.
- **Integration tests** spin up an in-memory Turso instance (`":memory:"`) and run the full migration set + test fixtures.

Reference: the test harness inside `tauri-plugin-turso/tests/`.

---

## Anti-patterns

| Anti-pattern                                                                                     | Why                                                                | Use instead                                        |
| ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------ | -------------------------------------------------- |
| `format!("SELECT * FROM books WHERE id = {id}")`                                                 | SQL injection.                                                     | Parameterized `?`.                                 |
| Embedded DB calls from the Tauri command thread without `tokio::spawn_blocking` for sync drivers | Blocks the runtime.                                                | Use the async Turso API; if blocking, offload.     |
| Cross-system writes from Rust (writing to Supabase directly)                                     | Authentication / RLS confusion; bypasses BFF policies.             | Always go through `apps/readest-app/src/app/api/`. |
| `SELECT *` in production queries                                                                 | Schema changes silently break ordering / column-count assumptions. | Enumerate columns.                                 |
| Re-fetching the same row in a tight loop                                                         | N+1.                                                               | Batch via `IN (...)` or join.                      |
