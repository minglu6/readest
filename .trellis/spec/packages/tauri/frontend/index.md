# packages/tauri (frontend)

> **This is a git submodule** at `packages/tauri`, sourced from <https://github.com/readest/tauri> (a Readest fork of upstream Tauri).

---

## What it is

A fork of the Tauri v2 monorepo, tracking upstream `tauri-apps/tauri` with Readest-specific patches. Provides the Rust framework + JS API used by `apps/readest-app/src-tauri/`.

The fork exists for two reasons:
- Land critical fixes that upstream hasn't released yet.
- Carry Readest-specific behavior (custom protocol handlers, embedded-target tweaks) that upstream wouldn't accept.

---

## When you'd modify it

Rarely, and only for fixes that **must** ship in Readest before the next upstream release.

The workflow:

1. Make the change in `packages/tauri` directly.
2. Open a PR on the fork (`readest/tauri`).
3. Try to upstream it to `tauri-apps/tauri` so the fork can rebase off eventually.
4. Bump the submodule pointer in this repo.

---

## Conventions

- **Match upstream Tauri's code style** — `cargo fmt` + `cargo clippy` as upstream configures.
- **Don't add Readest-specific business logic** here. That belongs in `apps/readest-app/src-tauri/` or in a Readest custom plugin under `src-tauri/plugins/`.
- **Document every divergence from upstream** in the fork's commit messages with a clear reason — "carry until upstream PR #1234 lands" or "Readest-only behavior, intentional".

---

## When in doubt

1. Search upstream `tauri-apps/tauri` issues/PRs for the same problem first.
2. If a fix is host-app-specific, prefer a Readest plugin over patching the framework.
3. Rebase off upstream periodically to minimize divergence.
