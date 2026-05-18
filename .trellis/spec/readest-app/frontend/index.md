# readest-app Frontend Guidelines

> Project-specific conventions for `apps/readest-app/` frontend code.
> Authoritative companions: [DESIGN.md](../../../../apps/readest-app/DESIGN.md) (design language) and [CLAUDE.md](../../../../apps/readest-app/CLAUDE.md) (high-level rules).

---

## What this app is

Next.js 16 (App Router, Turbopack) + Tauri v2 hybrid ebook reader. Runs on:

- **Web** (Cloudflare Workers via @opennextjs/cloudflare)
- **Desktop** (macOS / Windows / Linux via Tauri)
- **Mobile** (iOS / Android via Tauri)
- **E-ink readers** (every UI must work under `[data-eink='true']`)

The same React tree renders on all six targets — platform branching uses `getNativeAppService()` from `src/services/environment.ts`, not separate codebases.

---

## Guidelines Index

| Guide                                             | Purpose                                                                                     |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| [Directory Structure](./directory-structure.md)   | What goes in `src/{app,components,services,store,hooks,libs,utils,types,context,workers}/`. |
| [Component Guidelines](./component-guidelines.md) | Adwaita-aligned surface tiers, action vocabulary, BoxedList chassis, e-ink rules.           |
| [Hook Guidelines](./hook-guidelines.md)           | When to write a hook vs a util, store-coupled hooks, side-effect rules.                     |
| [State Management](./state-management.md)         | Zustand stores (file-per-domain) vs React Context vs local state.                           |
| [Quality Guidelines](./quality-guidelines.md)     | Lint, test-first, verification (Biome + tsgo + Vitest + Playwright).                        |
| [Type Safety](./type-safety.md)                   | No `any`, strict mode, type vs interface, type-narrowing patterns.                          |

---

## Three rules that override everything else

1. **E-ink first.** Every new UI must look right under `[data-eink='true']`. Don't rely on shadow/gradient/color alone for hierarchy. Use `eink-bordered` + `btn-primary` per DESIGN.md §2.6.
2. **RTL via logical properties.** Use `ps-*`/`pe-*` not `pl-*`/`pr-*`. Grep test: `\b(pl|pr|ml|mr|left-|right-|text-left|text-right|border-l|border-r|rounded-l|rounded-r)-` should hit zero in your diff. DESIGN.md §2.8.
3. **Test-first for fixes.** Write the failing test before the fix. `.claude/rules/test-first.md`.

---

## When in doubt

Check existing code first — Readest has settled patterns for most things:

- Settings rows → `src/components/settings/primitives/`
- Theme/color → `src/styles/themes.ts` + `useTheme`
- Routes → `src/app/`
- Cross-platform branching → `src/services/environment.ts` + `src/utils/bridge.ts`

If you're writing something new, search for an analogous existing feature first.
