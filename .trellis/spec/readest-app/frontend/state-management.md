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
