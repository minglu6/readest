# Directory Structure (Rust backend)

`apps/readest-app/src-tauri/` layout. The crate uses standard Cargo conventions with Tauri-specific additions.

---

## Crate root

```
src-tauri/
├── Cargo.toml          # crate manifest — name = "Readest", lib name = "readestlib"
├── Cargo.lock
├── tauri.conf.json     # Tauri runtime config (windows, scopes, allowlists, etc.)
├── build.rs            # tauri-build invocation
├── src/                # Rust sources
├── plugins/            # custom Tauri plugins (one sub-crate each)
├── icons/              # app icons
├── capabilities/       # Tauri capability declarations
├── gen/                # generated Tauri code (do NOT edit by hand)
└── target/             # cargo build output (gitignored)
```

---

## `src/` layout

```
src/
├── lib.rs              # entrypoint — registers commands, plugins, sets up windows
├── main.rs             # thin desktop binary wrapper
├── dir_scanner.rs      # directory walking
├── transfer_file.rs    # download_file / upload_file commands
├── discord_rpc.rs      # desktop-only — Discord rich presence
├── macos/              # macOS-specific
├── windows/            # Windows-specific
├── android/            # Android-specific
└── ios/                # iOS-specific
```

**One module = one cohesive concern.** `transfer_file.rs` owns both upload and download because they share streaming primitives; `dir_scanner.rs` stays alone because it has nothing to share with file transfer.

---

## Platform sub-modules

The four platform folders (`macos/`, `windows/`, `android/`, `ios/`) hold code that only compiles for that target. They're gated at the module level in `lib.rs`:

```rust
#[cfg(target_os = "macos")]
mod macos;

#[cfg(target_os = "windows")]
mod windows;
```

Inside, platform sub-modules use their native bindings:

- `macos/` — `cocoa`, `objc` crates (declared `#[macro_use]` at the top of `lib.rs`).
- `windows/` — `windows` crate or WinAPI bindings.
- `android/` — JNI via `tauri-plugin-native-bridge`.
- `ios/` — Objective-C interop via the `objc` crate.

**Don't put cross-platform logic inside a platform folder.** If a module compiles on three targets but not the fourth, it belongs at `src/` root with `#[cfg(not(target_os = "ios"))]`-style guards.

---

## `plugins/` — custom Tauri plugins

```
plugins/
├── tauri-plugin-native-bridge/    # JNI / Obj-C bridge for mobile native UI
├── tauri-plugin-native-tts/       # platform TTS engines (AVSpeechSynthesizer / Android TextToSpeech)
└── tauri-plugin-turso/            # SQLite via Turso embedded
```

Each plugin is a self-contained Cargo sub-crate with its own `Cargo.toml`, `src/`, and (sometimes) Kotlin/Swift sources for mobile FFI. **Plugins are versioned independently** — bump them only when their public API changes.

When writing a new plugin: copy the closest existing one as a template. The conventions for command registration, error types, and JNI wiring are easier to copy than to specify.

---

## File naming

- **Modules**: `snake_case.rs` (e.g. `transfer_file.rs`).
- **Folder modules**: `snake_case/mod.rs` is fine, but prefer flat files unless the module has more than ~500 lines.
- **Tests**: `#[cfg(test)] mod tests { ... }` at the bottom of the module file. Use a separate `tests/` folder only for integration tests.

---

## What NOT to do

- **No `mod.rs` in `src/`** unless a module truly needs sub-files. Most Readest modules are flat single files.
- **No top-level `utils/` or `common/` dustbin.** Pure helpers go inside the module that uses them; if shared across modules, give them a real domain name.
- **No conditional types** — if a struct's shape differs by platform, it's two different types, not one with `#[cfg]` fields. Express the difference in the trait/enum layer.
