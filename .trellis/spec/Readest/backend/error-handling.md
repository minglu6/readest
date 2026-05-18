# Error Handling

Standard Rust `Result<T, E>` with `thiserror`-derived error types. No panics in production paths.

---

## Hard rules

1. **`Result` everywhere, propagated with `?`.** Never `unwrap()` or `expect()` outside tests or `Cargo.toml`-validated constants.
2. **One `Error` type per module**, derived from `thiserror::Error`. Convert from upstream errors via `#[from]`.
3. **Tauri commands return `Result<T, String>`** at the boundary — Tauri serializes the error to the JS side as a string. The internal error type stays rich; the boundary stringifies via `.to_string()` or `format!("{e}")`.
4. **Log before propagating** when the call site can't recover and the failure deserves an audit trail.

---

## Defining error types

```rust
use thiserror::Error;

#[derive(Debug, Error)]
pub enum TransferError {
    #[error("file not found: {0}")]
    NotFound(PathBuf),

    #[error("io error: {0}")]
    Io(#[from] std::io::Error),

    #[error("network error: {0}")]
    Network(#[from] reqwest::Error),

    #[error("permission denied: {reason}")]
    PermissionDenied { reason: String },
}
```

- **Variant names are role-named** (`NotFound`, `PermissionDenied`), not type-named.
- **Display message starts lowercase** (Rust convention) and includes the relevant value.
- **`#[from]` to flatten upstream errors** so `?` propagates them without manual conversion.

---

## Command-layer pattern

Tauri commands wrap rich errors into `String` at the boundary:

```rust
#[command]
async fn upload_file(path: PathBuf, url: String) -> Result<UploadResponse, String> {
    transfer_file::upload(&path, &url)
        .await
        .map_err(|e| {
            log::error!("upload failed: {e}");
            e.to_string()
        })
}
```

- **Map at the boundary**, not deeper — internal functions keep `Result<T, TransferError>` for rich matching.
- **Log first, stringify second.** The frontend only sees the string; the backend log keeps the full chain.

---

## When to use `anyhow`

Almost never. `anyhow::Error` is fine in:

- `main.rs` startup code where the error just needs to print and exit.
- Quick exploratory binaries / examples.

Production paths use `thiserror` because matchable variants enable retries, telemetry tagging, and frontend-side branching.

---

## `unwrap` / `expect` — when allowed

- **Tests** (`#[cfg(test)]`) — fine, panic is the failure signal.
- **`OnceCell` / `Mutex` lock that can never poison in our code** — use `expect("<invariant explanation>")` with a written-out reason; reviewer must agree the panic is genuinely impossible.
- **Constants validated at compile time** (`include_str!`, `concat!`) — `unwrap` is acceptable but `expect("invariant")` is preferred.

Anywhere else: convert to `Result` and propagate.

---

## Panicking from FFI

Tauri's FFI boundary will abort on panic in some configurations. **Never let a panic cross the FFI boundary.** Wrap suspect code in `catch_unwind` if you must, or refactor to return `Result`.

---

## Anti-patterns

| Anti-pattern                                                   | Why                                                       | Use instead                                                   |
| -------------------------------------------------------------- | --------------------------------------------------------- | ------------------------------------------------------------- |
| `.unwrap()` in a command body                                  | Crashes the backend; frontend gets a generic Tauri error. | `?` + `.map_err`.                                             |
| `Result<T, Box<dyn Error>>`                                    | Erases type info; can't match in callers.                 | Define a `thiserror` enum.                                    |
| Returning `String` errors throughout the call stack            | Lossy; no machine-readable category.                      | Internal `enum` errors; stringify only at the Tauri boundary. |
| Catching every error with a wildcard variant (`Other(String)`) | Defeats the point of typed errors.                        | Add specific variants for each upstream cause.                |
| Silently ignoring `Err(_)` from a logger or telemetry call     | Hides real failures during incidents.                     | At least `log::warn!`.                                        |
