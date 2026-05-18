# tauri-plugin-turso (frontend)

> **This is a git submodule** at `apps/readest-app/src-tauri/plugins/tauri-plugin-turso`, sourced from <https://github.com/readest/tauri-plugin-turso>.

---

## What it is

A custom Tauri v2 plugin embedding the Turso (SQLite-compatible) database into Readest's desktop and mobile builds. Provides:

- A Rust client surface for the host crate (`apps/readest-app/src-tauri/`).
- A TypeScript bridge so `apps/readest-app/src/` can read/write the local DB via `invoke(...)`.

---

## When you'd modify it

- Adding new schema migrations.
- Exposing new query helpers to the host.
- Updating the embedded Turso version.

Most application-level data access should go through `apps/readest-app/src-tauri/`-side wrappers, not by changing this plugin.

---

## Conventions

- Follow Tauri v2 plugin conventions (see `packages/tauri-plugins` for templates).
- Migrations are forward-only and numbered.
- Don't expose raw SQL strings to TS — wrap queries with typed helpers so the boundary stays type-safe.

For Rust-side database conventions, see [Readest backend / database-guidelines](../../../../../../Readest/backend/database-guidelines.md).
