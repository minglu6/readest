# packages/js-mdict (frontend)

> **This is a git submodule** at `packages/js-mdict`, sourced from <https://github.com/readest/js-mdict> (Readest fork).

---

## What it is

JavaScript/TypeScript parser for `.mdx` / `.mdd` dictionary files (the Mdict format). Used by Readest's built-in dictionary feature when readers attach external Mdict files.

---

## When you'd modify it

- Adding support for new Mdict variants / versions.
- Performance optimizations on large dictionaries.
- Memory-footprint improvements (mobile / e-ink readers are RAM-constrained).

---

## Conventions

- TypeScript source, consumed by `apps/readest-app/` via tsconfig paths (`packages/js-mdict/src/`).
- `import 'fflate'` inside js-mdict sources requires the host webpack/turbopack alias (already configured in `apps/readest-app/next.config.mjs`) — when bumping js-mdict, verify the alias still resolves.
- Match the upstream code style; no Readest-specific business logic.

---

## When in doubt

Check the submodule's README and `git log` for recent contracts. The host app's dictionary feature is the only consumer — verify changes against `apps/readest-app/src/components/` dictionary code.
