# packages/qcms (frontend)

> **This is a git submodule** at `packages/qcms`, sourced from <https://github.com/mozilla/pdf.js.qcms> (Mozilla's QCMS — Quick Color Management System — extracted from pdf.js).

---

## What it is

A color management library Readest uses for accurate color rendering when displaying PDFs and color-managed images. Sourced from upstream Mozilla without Readest-specific patches.

---

## When you'd modify it

Effectively never. This is a vendored Mozilla dependency. Updates happen by bumping the submodule to a newer Mozilla commit.

---

## Conventions

- **Don't patch qcms locally.** If a fix is needed, file it upstream.
- **Treat this as a black-box dependency** — call its public API from `apps/readest-app/src/services/` or the foliate-js renderer; don't inspect or modify internals.

---

## When in doubt

Check upstream `mozilla/pdf.js`'s color management docs and the qcms submodule's own README.
