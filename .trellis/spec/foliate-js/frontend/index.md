# foliate-js (frontend)

> **This is a git submodule** at `packages/foliate-js`, sourced from <https://github.com/readest/foliate-js> (a fork of upstream foliate-js).

---

## What it is

Vanilla JavaScript ebook rendering engine — the core paginator powering Readest's reader. Renders EPUB, MOBI, AZW3, FB2, CBZ via `<iframe>`-isolated content frames. No build step; ES modules consumed directly.

---

## When you'd modify it

Almost never from the host repo. Changes should land in the submodule's own repo first, then bump the submodule pointer here.

Local changes to `packages/foliate-js/*` directly are **only acceptable** as a tracer-bullet for testing a fix before upstreaming — and they must be reverted before merging the host PR.

---

## Conventions

- **No TypeScript** — keep parity with upstream (vanilla JS only).
- **No bundler** — `<script type="module">` imports the files directly.
- **No Tailwind** — internal CSS for the paginated frame.
- Style: match upstream's existing patterns (look at neighboring files).

---

## Integration points (from readest-app)

- `apps/readest-app/src/services/foliate.ts` and surrounding components configure foliate-js.
- The OPDS parser at `packages/foliate-js/opds.js` is used by `apps/readest-app/src/services/opds/` — it supports both OPDS 1.x and OPDS 2.0.

---

## When in doubt

1. Check upstream `packages/foliate-js/README.md` and `git log` inside the submodule.
2. If a change is host-app-only (Readest-specific behavior), wrap it at the call site in `src/services/`, not inside the submodule.
