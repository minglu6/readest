# Readest (src-tauri) Backend Guidelines

The `Readest` crate at `apps/readest-app/src-tauri/` is the Rust backend powering the desktop (macOS / Windows / Linux) and mobile (iOS / Android) builds. The browser/web build does not load it — see [readest-app frontend spec](../../readest-app/frontend/) for the web-only paths.

---

## What this crate is

- **Crate name**: `Readest` (capital R, per `Cargo.toml`).
- **Lib name**: `readestlib` — exposed as `staticlib`, `cdylib`, and `lib` so Tauri mobile FFI bindings can link against the right target.
- **Edition**: 2021. **MSRV**: 1.77.2.
- **Role**: Tauri v2 backend — owns commands invoked from the React frontend, file/IO scopes, platform-specific code, and three custom Tauri plugins.

---

## Guidelines Index

| Guide                                           | Purpose                                                                     |
| ----------------------------------------------- | --------------------------------------------------------------------------- |
| [Directory Structure](./directory-structure.md) | Source layout, platform sub-modules, plugin organization.                   |
| [Error Handling](./error-handling.md)           | `thiserror` types, `Result<T, E>` conventions, command error serialization. |
| [Logging Guidelines](./logging-guidelines.md)   | `log` crate macros, levels, what to log.                                    |
| [Database Guidelines](./database-guidelines.md) | Sqlite (Turso) access via `tauri-plugin-turso`.                             |
| [Quality Guidelines](./quality-guidelines.md)   | `cargo fmt`, `cargo clippy`, test layout.                                   |

---

## Hard rules

1. **All platform branching uses `#[cfg(target_os = "...")]`** at module / function boundaries — not `if` checks at runtime.
2. **No `unwrap()` / `expect()` in production paths.** Return `Result` and propagate with `?`. Reserve `unwrap` for `Cargo.toml`-validated constants or tests.
3. **Tauri commands are async only when they do I/O.** Sync commands stay sync; the frontend awaits the promise regardless.
4. **Custom plugins live under `src-tauri/plugins/`** with their own `Cargo.toml`. Today: `tauri-plugin-native-bridge`, `tauri-plugin-native-tts`, `tauri-plugin-turso`.

---

## Cross-platform reality

`src-tauri/src/`:

```
lib.rs              # entrypoint — registers commands, plugins, platform setup
main.rs             # thin wrapper for desktop binary
dir_scanner.rs
transfer_file.rs    # download_file / upload_file commands
discord_rpc.rs      # desktop-only (#[cfg(any(target_os = "macos", "windows", "linux"))])
macos/              # macOS-specific code
windows/            # Windows-specific code
android/            # Android-specific code
ios/                # iOS-specific code
```

Adding a new feature with platform variance:

1. Define the trait/interface in the cross-platform module.
2. Provide `#[cfg(target_os = "...")]`-gated implementations in `macos/`, `windows/`, etc.
3. Stub the unsupported platforms with a clear `Result::Err(NotSupported)` rather than failing to compile — keeps the dev cycle painless.

---

## Frontend ↔ Backend contract

The React frontend calls Rust via `invoke<T>('command_name', { args })` (see `src/utils/bridge.ts` on the TS side). Always:

- **Name commands `snake_case`**, mirror in `bridge.ts` with the same name.
- **Type the return** — write a TypeScript type in `src/types/` matching the Rust struct (`serde`-serialized). Don't return raw `String` JSON.
- **One command, one purpose.** If a command needs a verb-noun pair (e.g. `transfer_file::upload_file`, `transfer_file::download_file`), put them in a focused module.

---

## When in doubt

- For commands: read `lib.rs` to see the registration pattern.
- For plugin authoring: read one of the 3 plugins under `src-tauri/plugins/` as a template.
- For platform branching: grep for `#[cfg(target_os` in `src-tauri/src/` for examples.
