# Quality Guidelines

Authoritative rules:

- `apps/readest-app/.claude/rules/test-first.md`
- `apps/readest-app/.claude/rules/verification.md`
- `apps/readest-app/.claude/rules/typescript.md`

---

## Test-first for bug fixes

When fixing a bug:

1. **Write a failing test** that reproduces the bug.
2. **Run the test** to confirm it fails as expected.
3. **Apply the fix.**
4. **Re-run** the test (now passing) plus `pnpm test` to catch regressions.

This is non-negotiable for bug fixes. New features can skip step 1 if the feature is exploratory, but production code paths must have at least one test before merge.

---

## Verification checklist (before marking work complete)

| Step              | Command                    | When                                |
| ----------------- | -------------------------- | ----------------------------------- |
| Unit tests        | `pnpm test`                | Always                              |
| Lint + type-check | `pnpm lint` (Biome + tsgo) | Always                              |
| Lua tests         | `pnpm test:lua`            | If `apps/readest.koplugin/` changed |
| Rust format       | `pnpm fmt:check`           | If `src-tauri/` changed             |
| Rust lint         | `pnpm clippy:check`        | If `src-tauri/` changed             |
| Format            | `pnpm format` (Prettier)   | Before commit                       |

If you "don't need to run tests because it's a small change" — run them anyway. The verification rule exists precisely because "small changes" are where regressions hide.

---

## Test layout

- **Unit tests** live in `src/__tests__/`, mirroring source: `__tests__/libs/auth/sungrow-provider.test.ts` tests `libs/auth/SungrowSSOProvider.ts`.
- Use **Vitest + jsdom**.
- Single file: `pnpm test -- src/__tests__/utils/misc.test.ts`.
- Watch mode: `pnpm test -- --watch`.
- **Browser tests** (Playwright + Chromium): `pnpm test:browser`. Reserve for things that can't be tested in jsdom (real layout, scroll, drag).
- **Tauri integration**: `pnpm tauri:dev:test` to start the app, then `pnpm test:tauri` for webdriver-driven tests.

### Vitest storage environment

`vitest.setup.ts` owns browser-storage compatibility for the whole jsdom suite. This machine can expose an incomplete Node-level `localStorage` object before jsdom finishes installing its own APIs, especially under local `NODE_OPTIONS`; tests should not paper over that one file at a time.

Required behavior:

- If `localStorage` or `sessionStorage` is missing `getItem`, `setItem`, `removeItem`, `clear`, or `key`, the setup file installs an in-memory `Storage`-compatible fallback.
- `StorageEvent` construction must keep working when a test passes `storageArea: window.localStorage`; cross-tab auth tests depend on that.
- Feature tests may still mock storage only when the behavior under test is the storage failure itself.

---

## Forbidden patterns

| Anti-pattern                                                                                         | Why                                                   | Use instead                                                                                               |
| ---------------------------------------------------------------------------------------------------- | ----------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `any`                                                                                                | Type-check + `.claude/rules/typescript.md` forbid it. | `unknown`, generics, type guards.                                                                         |
| `// @ts-ignore`                                                                                      | Hides errors; rots over time.                         | `// @ts-expect-error <reason + ticket>` if truly unavoidable, then file an issue to remove it.            |
| Commit with failing tests                                                                            | CI will block; wastes reviewer's time.                | Fix the failure or revert the offending change.                                                           |
| `console.log` in production paths                                                                    | Pollutes user devtools; can leak data.                | Use the structured logger if one exists, or remove before commit.                                         |
| Inline `text-sm` on settings rows                                                                    | Breaks the 14/16 mobile bump (DESIGN.md §5).          | Inherit from `.settings-content`, use `<SettingLabel>`.                                                   |
| Direction-bound Tailwind (`pl-*`, `ml-*`, `text-left`, `border-l`, `rounded-l-*`, absolute `left-*`) | Breaks RTL.                                           | Logical equivalents (`ps-*`, `ms-*`, `text-start`, `border-s`, `rounded-s-*`, `start-*`). DESIGN.md §2.8. |
| `window.__TAURI__` / `typeof window` ad-hoc in components                                            | Scatters platform branching, hard to test.            | `getNativeAppService()` from `src/services/environment.ts`.                                               |
| New top-level `src/` directory                                                                       | Existing structure covers every category.             | Add a sub-folder inside an existing top-level.                                                            |

---

## Code reviews look for

- **Spec compliance**: surface tier (window/view/card), action vocabulary (CTA/flat/pill/destructive/listExtension), boxed-list anatomy.
- **E-ink survival**: toggle Settings → Misc → Eink and verify hierarchy is still readable.
- **RTL survival**: grep for direction-bound classes; mentally flip the layout.
- **Cross-layer drift**: if a constant is duplicated across files, raise it.
- **Single source of truth**: business terms (e.g. secrecy levels in admin, theme palette in `themes.ts`) live in exactly one place.

---

## When CI is red

1. Read the failing job's logs.
2. Reproduce locally with the same command (`pnpm test` / `pnpm lint`).
3. Fix the root cause. Don't `--no-verify`, don't disable the rule.
4. If the rule itself is wrong, change it in a separate PR with explanation.
