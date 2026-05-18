# packages/tauri-plugins (frontend)

> **This is a git submodule** at `packages/tauri-plugins`, sourced from <https://github.com/readest/tauri-plugins-workspace> (a Readest fork of upstream `tauri-apps/plugins-workspace`).

---

## What it is

The official Tauri plugins workspace, forked for the same reasons as `packages/tauri` — to carry critical patches and Readest-specific tweaks ahead of upstream releases.

Plugins inside: `fs`, `shell`, `dialog`, `notification`, `opener`, `os`, `oauth`, etc. — the standard set that `apps/readest-app/src-tauri/Cargo.toml` depends on.

---

## When you'd modify it

Same flow as `packages/tauri`:

1. Patch the fork.
2. PR upstream where reasonable.
3. Bump the submodule pointer.

Readest-only plugins (custom UI bridges, TTS, Turso) do NOT live here — they live in `apps/readest-app/src-tauri/plugins/`.

---

## Conventions

- Match upstream's per-plugin style.
- Document every divergence in commit messages.
- Keep the fork small. If a feature needs more than a small patch, build a Readest custom plugin under `apps/readest-app/src-tauri/plugins/` instead.
