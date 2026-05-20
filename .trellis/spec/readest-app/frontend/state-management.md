# State Management

Three layers, by audience:

1. **Local state** — `useState` / `useReducer`. Lives inside one component.
2. **Zustand store** (`src/store/`) — shared across components for a single domain.
3. **React Context** (`src/context/`) — environment + session-scoped singletons that providers must inject.

Server state in App Router (data fetched on the server) lives outside this triad — render it via Server Components and pass it down as props.

---

## Zustand: file-per-domain

`src/store/` has 18 stores, one per domain:

```
appLockStore        atmosphereStore     bookDataStore     customDictionaryStore
customFontStore     customOPDSStore     customTextureStore deviceStore
libraryStore        notebookStore       parallelViewStore proofreadStore
readerStore         settingsStore       sidebarStore      themeStore
trafficLightStore   transferStore
```

**Rule**: one domain = one store = one file. Don't create a `globalStore` that bags everything.

### Canonical store shape

```ts
// src/store/settingsStore.ts
import { create } from 'zustand';

interface SettingsState {
  // values
  settings: SystemSettings;
  isSettingsDialogOpen: boolean;
  // actions
  setSettings: (s: SystemSettings) => void;
  setSettingsDialogOpen: (open: boolean) => void;
  // async ops belong in the store, not the component
  saveSettings: (envConfig: EnvConfigType, settings: SystemSettings) => Promise<void>;
}

export const useSettingsStore = create<SettingsState>((set) => ({
  settings: {} as SystemSettings,
  isSettingsDialogOpen: false,
  setSettings: (settings) => set({ settings }),
  setSettingsDialogOpen: (open) => set({ isSettingsDialogOpen: open }),
  saveSettings: async (envConfig, settings) => {
    /* ... */
  },
}));
```

Conventions:

- **State + actions in one `interface`**, then `create<T>` against it.
- **Async actions are methods on the store**, not components. Components dispatch, the store coordinates I/O.
- **Selectors are inline** at call sites: `const settings = useSettingsStore((s) => s.settings)`. No `reselect`. Pull only what you need so unrelated changes don't re-render you.
- **Don't put React refs / DOM nodes in stores.**

### When to subscribe vs read

```ts
// Subscribe (re-renders when settings changes)
const settings = useSettingsStore((s) => s.settings);

// Read once outside React (event handlers, services)
const settings = useSettingsStore.getState().settings;
```

Outside-React reads via `useSettingsStore.getState()` are common in services and utilities. They don't subscribe.

### What does NOT go in a store

- Derived UI flags that are a function of other state — compute them in selectors or `useMemo`.
- Server state that has its own freshness model (sync data, OPDS feeds) — those go through services with their own caching.
- Per-component ephemeral state — keep that as `useState`.

---

## React Context: 5 providers, all singletons

`src/context/`:

| Context           | Holds                                             | Used in                              |
| ----------------- | ------------------------------------------------- | ------------------------------------ |
| `AuthContext`     | Identity + AuthSession from the SSO provider      | Anything that needs the current user |
| `EnvContext`      | `NativeAppService` (platform adapter) + envConfig | Anything that branches by platform   |
| `SyncContext`     | Sync session + pull/push handles                  | Sync-aware features                  |
| `DropdownContext` | Open-dropdown coordination (one open at a time)   | Dropdown-menu primitives             |
| `PHContext`       | PostHog analytics client                          | Telemetry hooks                      |

Context is for **values that don't change frequently** and **must be injected by a provider at app root** (env, session, analytics client). For frequently-changing state, use Zustand instead.

---

## Local state — when is `useState` enough

- Form field values that only one component reads.
- Toggle state for an expandable section that doesn't escape its container.
- Hover/focus state that drives only this component's UI.

If lifting prop-drills more than two levels, **stop and lift to a store** instead.

---

## Server vs client state in App Router

- **Server Components** (no `'use client'`): fetch data, render the initial tree. Use `next/headers` for cookies/headers as needed.
- **Client Components** (`'use client'`): only when the component uses refs, browser APIs, state hooks, or store subscriptions.

Don't `'use client'` an entire page when only the interactive part needs it. Split: server page renders shell + passes data → small client component handles interactivity.

Example: `apps/readest-admin/src/app/books/page.tsx` is a Server Component that reads the auth header on the server and passes book data to `BooksListClient.tsx` (the interactive table).

---

## Hydration safety

When a client component depends on `window` / locale / theme / authenticated user:

```tsx
const [isMounted, setIsMounted] = useState(false);
useEffect(() => setIsMounted(true), []);
if (!isMounted) return null;
```

This avoids server/client mismatch. Pattern is used in `src/app/auth/page.tsx`.

Browser extensions that mutate the HTML (e.g. `immersive-translate` adding `data-immersive-translate-page-theme`) trigger a benign hydration warning — that's not yours to fix, but real mismatches in your own code are.

---

## Anti-patterns

| Anti-pattern                                            | Why                                                        | Use instead                                          |
| ------------------------------------------------------- | ---------------------------------------------------------- | ---------------------------------------------------- |
| One mega-store with all app state                       | Forces global re-renders, hides domain boundaries.         | One store per domain (current convention).           |
| Storing JSX/elements in a store                         | Can't serialize, breaks devtools, leaks refs.              | Store data, render JSX in components.                |
| `useContext` for changing values (counter, list filter) | Provider re-renders all consumers.                         | Zustand store with selectors.                        |
| Effects that sync state from store A to store B         | Race conditions, double renders.                           | A single derived selector or a hook that reads both. |
| Reading `useFooStore.getState()` inside render          | Breaks subscription — component won't re-render on change. | Use the hook form `useFooStore((s) => s.foo)`.       |

## Gotchas: misleading field names

Some keys in `useSettingsStore.settings` read like one thing but mean another. Don't trust the name — grep the consumers before mutating.

### `settings.keepLogin` — auto-redirect flag, NOT "remember login"

**Reads as**: "should we remember the user's login across sessions?"
**Actually means**: "if there's no authenticated user, auto-redirect to `/auth`."

**Consumers** (`grep keepLogin apps/readest-app/src/`):

- `apps/readest-app/src/app/library/page.tsx` — `else if (settings.keepLogin) { router.push('/auth'); }`
- `apps/readest-app/src/hooks/useSync.ts` — gates two pull-from-server effects on `keepLogin === true && !user`

All three sites only act when `keepLogin === true`. Setting it to `false` **disables** the route guard and the sync gating, not the other way around.

**Don't**: set `keepLogin: false` during logout to "stop remembering" the user. That breaks the `/library` route guard — a logged-out user who navigates back to `/library` will see an empty shell instead of being redirected to `/auth`.

**Do**: leave `keepLogin` untouched on logout. Clearing the auth token (via `AuthContext.applySession(null)`) already drops `user` to `null`, and the existing `keepLogin && !user` check then handles the redirect.

**Why the name is misleading**: historical — the flag was originally written when "remember login" and "auto-redirect" were coupled. They've drifted apart in semantics but the field name didn't follow. Renaming is out of scope for any single task; the workaround is to grep before you mutate.

## Settings field classification: what gets cleared on logout

`useSettingsStore.settings` (typed as `SystemSettings`, `src/types/settings.ts`) is NOT a uniform bag of "reading preferences." Every field falls into one of three categories with different lifecycle rules. When adding a new settings field, decide which category it belongs to and wire `handleLogout` (`src/hooks/useUserActions.ts`) accordingly.

### The three categories

| Category                                                                                                | Logout behavior | Examples                                                                                                                                                                                                            |
| ------------------------------------------------------------------------------------------------------- | --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Reading preference** — describes how the user wants to read, independent of identity                  | **Keep**        | `globalViewSettings`, `defaultFontSize`, `lastFont*`, `theme*`, `keepLogin`                                                                                                                                         |
| **User-bound session state** — derived from "who I am" / "what cloud state was visible to me last time" | **Clear**       | `lastSyncedAtBooks` / `lastSyncedAtConfigs` / `lastSyncedAtNotes` / `lastSyncedAtReplicas`, `lastOpenBooks`, `customFonts` / `customTextures` / `customDictionaries` / `opdsCatalogs` (replica-synced user content) |
| **3rd-party integration state** — paired with a user-managed access token for an external service       | **Keep**        | `readwise.lastSyncedAt`, `hardcover.lastSyncedAt` (cleared by the user disabling the integration, not by Readest logout)                                                                                            |

### Why this matters

Treating the whole `settings` object as a "preferences" bag during logout is **wrong** and breaks two things in production:

- **Stale sync cursors** → `lastSyncedAtBooks` etc. are passed to the sync server as `since=<timestamp>`. If they survive logout, the next user (or the same user after a clean re-login) gets "no changes since then" and `useBooksSync.updateLibrary` early-returns at `useBooksSync.ts:99` — local library stays empty, `<main>` doesn't render the bookshelf at all.
- **Stale session state** → `lastOpenBooks` triggers auto-opening of book ids that may no longer exist in the current account's library, surfacing "Unable to open book" toasts.

### Don't

```ts
// handleLogout — incomplete (this was the v1 bug)
setSettings({
  ...settings,
  customFonts: [],
  customTextures: [],
  customDictionaries: [],
  opdsCatalogs: [],
  // ❌ Forgot lastSyncedAt* (sync cursors) and lastOpenBooks (session history)
});
```

### Do

```ts
// handleLogout — clear ALL user-bound session state in one spread
setSettings({
  ...settings,
  // Replica-synced user content (cleared together with library.json)
  customFonts: [],
  customTextures: [],
  customDictionaries: [],
  opdsCatalogs: [],
  // Sync cursors — must reset to 0 so the next pull asks for the full snapshot
  lastSyncedAtBooks: 0,
  lastSyncedAtConfigs: 0,
  lastSyncedAtNotes: 0,
  lastSyncedAtReplicas: {},
  // Session history
  lastOpenBooks: [],
});
```

### Checklist when adding a new settings field

1. Ask: does the value depend on "who is logged in" or "what cloud state I last saw"? If yes → it's user-bound session state → add to the logout spread.
2. Sync cursors are always user-bound — if you add `lastSyncedAtX`, also add it to the spread (and reset to the same type's zero value: `0` for numbers, `{}` for `Record`, `[]` for arrays).
3. If the field is a 3rd-party integration cursor (paired with an integration token the user manages), it belongs to the integration's own lifecycle (disable/re-enable), not to Readest logout.
4. Don't trust the field name alone. `keepLogin` looks user-bound but is actually a reading preference (see gotcha above). Grep the consumers when in doubt.
