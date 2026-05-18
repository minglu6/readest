# Logging Guidelines

Use the standard `log` crate macros. Levels matter — they shape what users see when filing bug reports.

---

## Levels

| Macro         | When                                                                                                    |
| ------------- | ------------------------------------------------------------------------------------------------------- |
| `log::error!` | The operation failed and the caller needs to know. Always log before returning an error from a command. |
| `log::warn!`  | Recoverable issue; we degraded gracefully. (E.g. native TTS unavailable → fall back to web TTS.)        |
| `log::info!`  | Lifecycle events: startup, window created, plugin initialized, file scanned.                            |
| `log::debug!` | Detail that helps during debugging but is noise in production.                                          |
| `log::trace!` | Very high-frequency per-iteration logging. Off by default.                                              |

Default production filter is typically `info`; `debug`/`trace` are dev-time only.

---

## What to log

- **Errors with context.** Don't log "operation failed" — include the path, URL, user identifier, or whatever lets a maintainer find the affected request.
  ```rust
  log::error!("upload_file failed for {}: {e}", path.display());
  ```
- **Lifecycle transitions.** App start, window open/close, plugin load, IPC bridge ready. Frontends use these to debug "why did my command not register?".
- **Slow operations** at `debug` or `info`. If a directory scan takes a noticeable second, log start + duration.

---

## What NOT to log

- **Secrets** — access tokens, refresh tokens, password fields, signed URLs. Even at `error` level. The log file is a forensic artifact and ends up in bug reports.
- **User personal data** beyond what's needed to debug. Log identifiers (`user_no`), not names/emails.
- **Per-frame / per-byte data.** A directory scan that touches 10k files should log "scanned 10k files" once, not 10k lines.
- **Stack traces from upstream errors when `Display` already chains them.** `thiserror`'s `#[from]` + chained `Display` gives a clean message; dumping `{:?}` of every error is noise.

---

## Format conventions

- **Format string lowercase**, English. Match Rust's `Display` convention.
- **Include the action verb first**: `"upload_file failed: ..."`, `"window created: id=main"`, `"scoping path: ..."`.
- **Variables interpolated, not pre-stringified.** Use the `{var}` shorthand:
  ```rust
  log::error!("Failed to allow file in fs_scope: {e}");        // good
  log::error!("Failed to allow file in fs_scope: {}", e);      // also fine
  let msg = format!(...); log::error!("{msg}");                 // worse — extra allocation
  ```

---

## Logging from inside plugins

Plugins use the same `log` crate — the host wires up a single subscriber. Don't `println!` or `eprintln!` from a plugin; those bypass the log filter and crash mobile builds where stdout is unmapped.

---

## Test logging

Tests can use `env_logger::builder().is_test(true).try_init()` if a test exercises a code path that emits useful logs. Don't pollute test output otherwise — `--nocapture` is opt-in for a reason.

---

## Anti-patterns

| Anti-pattern                          | Why                                             | Use instead                                            |
| ------------------------------------- | ----------------------------------------------- | ------------------------------------------------------ |
| `println!` in production code         | Bypasses log filter; not captured in user logs. | `log::info!` / `log::debug!`.                          |
| Logging then re-logging in the caller | Double entries in the file, hard to count.      | Log once at the layer that owns the failure semantics. |
| Logging full request/response bodies  | Leaks secrets, bloats files.                    | Log the URL + status + size; redact body.              |
| `log::error!("{:#?}", entire_struct)` | Dumps everything including sensitive fields.    | Log specific fields you actually need.                 |
