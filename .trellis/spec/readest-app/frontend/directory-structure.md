# Directory Structure

`src/` layout under `apps/readest-app/`. Each directory has a single purpose — do not cross-pollinate.

---

## Top-level map

| Path                                  | What goes here                                                                                                                                                | What does NOT                                                   |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| `src/app/`                            | Next.js App Router pages + API routes. `app/api/**/route.ts` for HTTP endpoints, `app/<segment>/page.tsx` for routes.                                         | Business logic — extract to `src/services/` or `src/libs/`.     |
| `src/components/`                     | React UI. Feature-folder layout: `components/reader/`, `components/settings/`, `components/library/`, `components/assistant/`.                                | Domain logic; data fetching beyond simple `useEffect`.          |
| `src/components/primitives/`          | shadcn-style atoms (button, dialog, dropdown-menu, input, select, separator, tooltip, etc.). Imported via alias `@/components/ui/*`.                          | App-specific composed components — those go in feature folders. |
| `src/components/settings/primitives/` | Settings-only Adwaita primitives: `BoxedList`, `SettingsRow`, `SettingsSwitchRow`, `SettingsSelect`, `NavigationRow`, `SectionTitle`, `SettingLabel`, `Tips`. | Generic primitives — those go to `components/primitives/`.      |
| `src/services/`                       | Business logic that doesn't depend on React: TTS, translators, OPDS, sync, AI assistant, metadata, environment branching.                                     | UI / JSX.                                                       |
| `src/store/`                          | Zustand stores, **one file per domain**: `settingsStore.ts`, `readerStore.ts`, `libraryStore.ts`, `themeStore.ts`, etc.                                       | Cross-store orchestration — do it in components or hooks.       |
| `src/hooks/`                          | Custom React hooks. Naming `use<X>.ts`. Often glue between stores and components, or wrap browser APIs.                                                       | Pure utilities — those go to `src/utils/`.                      |
| `src/libs/`                           | Document loaders (`libs/document/`), payment, storage, sync, auth (`libs/auth/SungrowSSOProvider.ts`), crypto.                                                | UI; small one-off helpers.                                      |
| `src/utils/`                          | Pure functions, no React, no I/O. `bridge.ts`, `misc.ts`, `lang.ts`, `time.ts`, `ua.ts`.                                                                      | Anything stateful or with side effects.                         |
| `src/types/`                          | TypeScript type/interface definitions shared across modules: `auth.ts`, `book.ts`, `settings.ts`.                                                             | Class implementations.                                          |
| `src/context/`                        | React Context providers: `AuthContext`, `EnvContext`, `SyncContext`, `DropdownContext`, `PHContext`.                                                          | Long-lived state that should be in a Zustand store.             |
| `src/workers/`                        | Web Workers for CPU-heavy background tasks.                                                                                                                   | Anything that fits on the main thread.                          |
| `src/styles/`                         | Global CSS, theme tokens (`themes.ts`), and tailwind/daisyui overrides.                                                                                       | Component-scoped styles — use Tailwind classes inline.          |
| `src/__tests__/`                      | Vitest unit tests, mirror source structure: `__tests__/libs/auth/sungrow-provider.test.ts` tests `libs/auth/SungrowSSOProvider.ts`.                           | E2E / browser tests — those use Playwright fixtures elsewhere.  |
| `src-tauri/`                          | Rust backend. See [backend spec](../backend/index.md).                                                                                                        | TypeScript code.                                                |

---

## Path aliases (`tsconfig.json`)

- `@/*` → `./src/*`
- `@/components/ui/*` → `./src/components/primitives/*`

Always use aliases for imports — never relative paths that climb out of a feature folder (e.g., avoid `../../../utils/misc` in favor of `@/utils/misc`).

---

## When to add a new top-level directory

Don't, unless the new concept is genuinely orthogonal to all the above. Add a sub-folder inside the most-relevant existing top-level instead. The current layout has been stable through the Tauri migration, e-ink support, and the iSungrow SSO rewrite — new categories are rare.

---

## Cross-platform branching

Use `getNativeAppService()` from `src/services/environment.ts` to detect the platform once at startup and select the right implementation. Never sprinkle `if (window.__TAURI__)` or `typeof window` checks across components. Adapters live in `src-tauri/` (Rust) and `src/utils/bridge.ts` (TS façade for `@tauri-apps/api`).
