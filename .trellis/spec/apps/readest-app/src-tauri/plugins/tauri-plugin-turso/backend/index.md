# tauri-plugin-turso (backend)

> Submodule sourced from <https://github.com/readest/tauri-plugin-turso>. Bound into `apps/readest-app/src-tauri/` as a custom plugin.

---

## What it is (backend side)

The Rust crate that wraps `turso` (SQLite-compatible) and exposes:

- An async client API to the host crate.
- Command handlers registered into Tauri's plugin lifecycle.

The frontend bridge is documented in [frontend/index.md](../frontend/index.md).

---

## Rust conventions

This plugin follows the same conventions as the main Readest crate — see [Readest backend index](../../../../../../Readest/backend/index.md) for:

- `thiserror`-based error types.
- `log` crate for diagnostics.
- `cargo fmt --check` + `cargo clippy -- -D warnings` gates.

---

## When you'd modify it

- New schema migration files.
- Query helpers that abstract common access patterns.
- Bumping the embedded Turso dependency.

Treat each plugin change as a potentially breaking API change for the host. Bump the plugin's version and re-run the host's tests before merging.
