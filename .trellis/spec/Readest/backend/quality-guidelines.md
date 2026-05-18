# Quality Guidelines (Rust backend)

Authoritative rule: `apps/readest-app/.claude/rules/verification.md`. Rust-specific checks below.

---

## Required checks before commit

| Step   | Command                                                             | When                       |
| ------ | ------------------------------------------------------------------- | -------------------------- |
| Format | `pnpm fmt:check` (delegates to `cargo fmt --check` in `src-tauri/`) | Any change in `src-tauri/` |
| Lint   | `pnpm clippy:check` (`cargo clippy -- -D warnings`)                 | Any change in `src-tauri/` |
| Tests  | `cargo test` inside `src-tauri/` (and inside each `plugins/*/`)     | Any change in `src-tauri/` |
| Build  | `pnpm tauri dev` startup at least succeeds                          | Before opening PR          |

The pnpm root scripts cover Rust gates for the host platform. If you change platform-specific code (`#[cfg(target_os = "android")]` etc.), verify on that target — CI builds the matrix but a local check on the affected platform saves a CI round-trip.

---

## Rust style

- **Default to `cargo fmt`** — no manual whitespace fights. The CI gate is `cargo fmt --check`.
- **Clippy at `deny(warnings)`** — pedantic lints are off, but everything else must be clean.
- **Module-private by default.** Use `pub` only when something is genuinely cross-module. Use `pub(crate)` for crate-internal sharing.
- **Use `Result` and `?` liberally.** No `.unwrap()` outside tests / proven invariants.

---

## Naming

- **Modules / files**: `snake_case`
- **Types / traits**: `PascalCase`
- **Functions / methods / variables**: `snake_case`
- **Constants**: `SCREAMING_SNAKE_CASE`
- **Tauri commands**: `snake_case`, must match the TS-side `invoke<T>(name, ...)` literal.

---

## Test layout

- **Unit tests** inline at the bottom of each module:
  ```rust
  #[cfg(test)]
  mod tests {
      use super::*;
      #[test]
      fn parses_valid_path() { /* ... */ }
  }
  ```
- **Integration tests** in `tests/` at the crate root (or plugin crate root). One file per concern.
- **Mock external services** (`reqwest` HTTP, Turso DB) with their respective test crates; avoid live network.

---

## What needs a test

- Every Tauri command (happy path + at least one error path).
- Every error variant that has a non-trivial conversion (`#[from]` mappings are fine without a dedicated test).
- Platform-branching logic (test the cross-platform contract; trust the OS for the platform-specific call).

---

## What doesn't

- Pure pass-through to a well-tested upstream crate (e.g. a thin `reqwest::get` wrapper).
- Trivial getters / `Display` implementations.

---

## Build & dev workflow

| Task                     | Command                                        |
| ------------------------ | ---------------------------------------------- |
| Run desktop dev build    | `pnpm tauri dev` (root or `apps/readest-app/`) |
| Web-only dev (skip Rust) | `pnpm dev-web`                                 |
| Release desktop          | `pnpm tauri build`                             |
| Android release          | `pnpm dev-android`                             |
| iOS release              | `pnpm dev-ios`                                 |
| WebDriver E2E            | `pnpm tauri:dev:test` then `pnpm test:tauri`   |

Mobile builds need a configured toolchain (Android Studio / Xcode); the commands assume the standard setup documented in the Tauri v2 docs.

---

## Forbidden patterns

| Anti-pattern                                            | Why                                              | Use instead                                                  |
| ------------------------------------------------------- | ------------------------------------------------ | ------------------------------------------------------------ | --- | ---------------- |
| `unsafe` without a written invariant comment            | Reviewer can't verify the safety claim.          | `// SAFETY: <invariant>` directly above the block.           |
| Suppressing a clippy lint without explanation           | Hides genuine bugs.                              | `#[allow(clippy::<lint>)] // <why>` with a sentence.         |
| Cross-crate access to private fields via `pub` upgrades | Spreads coupling.                                | Add a method or move the type.                               |
| Holding a `Mutex` across an `.await`                    | Deadlocks.                                       | Drop the guard before awaiting, or use `tokio::sync::Mutex`. |
| `println!` / `eprintln!` in production code             | Bypasses log filter, breaks mobile builds.       | `log::info!` etc.                                            |
| `unwrap()` in a Tauri command                           | Crashes the backend, frontend gets opaque error. | `?` + `.map_err(                                             | e   | e.to_string())`. |
