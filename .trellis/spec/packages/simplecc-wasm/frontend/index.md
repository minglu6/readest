# packages/simplecc-wasm (frontend)

> **This is a git submodule** at `packages/simplecc-wasm`, sourced from <https://github.com/readest/simplecc-wasm>.

---

## What it is

WebAssembly build of OpenCC (Open Chinese Convert) for Simplified ↔ Traditional Chinese conversion. Used by Readest for cross-script search, library normalization, and content rendering when readers prefer one script.

---

## When you'd modify it

Rarely. Use cases:

- Update the OpenCC dictionary version.
- Adjust the WASM build flags for size/speed trade-offs.
- Add a new conversion profile beyond the standard `s2t` / `t2s`.

For host-app usage (calling the WASM from TS), no submodule changes are needed — the binding lives in `apps/readest-app/src/services/` or similar.

---

## Conventions

- WASM size is a budget. Don't add dictionaries unless required; profile before merging.
- Keep the JS binding API stable — host code in `apps/readest-app/` depends on it.
- Bump the submodule pointer **after** the host app verifies the new build doesn't break Chinese-script flows.

---

## When in doubt

Check the submodule's own README and the OpenCC project upstream.
