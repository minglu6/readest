# chore(deps): drop orphan stripe/assistant-ui/jwt-decode after PR3 cleanup

## Goal

PR3 (commit `c3383d4b` and the prior delete-AI/TTS/Stripe/IAP/Share
cleanup) removed the code that imported these packages, but
`package.json` and `next.config.mjs` still list them. Drop the dead
weight so installs are smaller, the dependency tree is honest, and CI
audit/SBOM tools stop flagging payment/AI-SDK packages that aren't
actually in use.

## What I already know

Confirmed (`grep -rn --include='*.ts' --include='*.tsx' "from ['\"](stripe|@stripe/|@assistant-ui/|jwt-decode)" apps/readest-app/src` → empty):

| Package                        | package.json line | Imports in src/ |
| ------------------------------ | ----------------- | --------------- |
| `@assistant-ui/react`          | 81                | 0               |
| `@assistant-ui/react-ai-sdk`   | 82                | 0               |
| `@assistant-ui/react-markdown` | 83                | 0               |
| `@stripe/react-stripe-js`      | 107               | 0               |
| `@stripe/stripe-js`            | 108               | 0               |
| `jwt-decode`                   | 156               | 0               |
| `stripe`                       | 178               | 0               |

Config-only references that must be cleaned up alongside the removal:

- `apps/readest-app/next.config.mjs:61-63` — `transpilePackages` array
  lists the 3 `@assistant-ui/*` packages. After removal Next.js would
  warn about non-existent packages in transpile list; remove those 3
  lines too.

Bonus discovery (out of scope unless user opts in): `ai`,
`ai-sdk-ollama`, and `streamdown` are also orphaned (zero imports in
src/, still in `package.json` lines 130/131/177 and `next.config.mjs`
lines 58/59/64).

## Requirements

- Remove **11 packages** from `apps/readest-app/package.json`:
  `@ai-sdk/react`, `@assistant-ui/react`, `@assistant-ui/react-ai-sdk`,
  `@assistant-ui/react-markdown`, `@stripe/react-stripe-js`,
  `@stripe/stripe-js`, `ai`, `ai-sdk-ollama`, `jwt-decode`, `stripe`,
  `streamdown`. (`@ai-sdk/react` added after spotting line 80 — same
  AI-sdk family, zero src/ imports.)
- Remove the matching entries from `apps/readest-app/next.config.mjs`
  `transpilePackages` array (lines 58-64 today contain `ai`,
  `ai-sdk-ollama`, `@ai-sdk/react`, `@assistant-ui/react`,
  `@assistant-ui/react-ai-sdk`, `@assistant-ui/react-markdown`,
  `streamdown`). Keep `@ai-sdk/react` only if it remains a real
  dependency elsewhere (check during impl).
- Regenerate `pnpm-lock.yaml` via `pnpm install`.

## Acceptance Criteria

- [ ] `package.json` no longer contains any of the targeted package
      names.
- [ ] `next.config.mjs` `transpilePackages` no longer references any
      removed package.
- [ ] `pnpm install` runs cleanly (no peer-dep warnings introduced).
- [ ] `pnpm lint` (Biome + tsgo) green.
- [ ] `pnpm test` green (no test imports any removed package).
- [ ] `pnpm build-web` (or at least `next build` for the web target)
      green — verifies the bundler is happy with transpilePackages diff.

## Definition of Done

- Tests / lint / typecheck / build green.
- `pnpm-lock.yaml` regenerated.
- Single commit; commit message names every removed package so future
  archaeology is grep-able.

## Out of Scope

- Removing other potentially-unused deps not in the targeted list
  (e.g., locales/ unused i18n keys, koplugin deps).
- Replacing any removed functionality (PR3 already deleted the code;
  nothing needs replacing).
- Touching submodule packages (e.g., `apps/readest-app/.claude/skills/gstack`
  references "stripe" in its own docs/tests — that's its own
  submodule, untouched).

## Technical Notes

- `pnpm-lock.yaml` is the authoritative lockfile (pnpm monorepo at
  repo root). Regenerate via `pnpm install` after editing
  `package.json`.
- Pre-push hook runs lint + tests, so if the removal breaks anything
  the push will fail before reaching the remote.
- Related history: see archived task
  `.trellis/tasks/archive/2026-05/05-14-sso-identity-migration/` for
  the PR3 cleanup that removed the code paths.
