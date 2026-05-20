# Hook Guidelines

Custom hooks live in `src/hooks/`. The directory has ~35 hooks today — read it before writing a new one; chances are something close already exists.

---

## Naming

`use<Subject>.ts` — file matches the export name. Exports the hook as a named `export const useX = ...`.

```ts
// src/hooks/useTheme.ts
export const useTheme = ({ systemUIVisible = true, appThemeColor = 'base-100' }: UseThemeProps = {}) => { ... }
```

Props type is named `Use<Subject>Props` and declared above the hook.

---

## When to write a hook vs a util

| Need                                                        | Where it goes                               |
| ----------------------------------------------------------- | ------------------------------------------- |
| Pure transformation, no React APIs, no I/O                  | `src/utils/`                                |
| Side effects (subscribe, listen, schedule)                  | `src/hooks/`                                |
| Browser API wrapper (Wake Lock, gamepad, drag, file picker) | `src/hooks/`                                |
| Glue between a store and a component view                   | `src/hooks/`                                |
| Platform-specific shim (uses `getNativeAppService()`)       | `src/hooks/` (the hook hides the branching) |

If the function takes no React hooks (`useEffect`/`useState`/etc.) and returns the same output for the same input, it belongs in `utils/`, not `hooks/`.

---

## Standard hook anatomy

Most Readest hooks follow this shape:

1. **Read stores** at the top (Zustand selectors).
2. **Pull context** if needed (`useEnv`, `useAuth`, `useSync`).
3. **Compute derived values** in `useMemo` only when computation is non-trivial.
4. **Side effects** in `useEffect` / `useCallback`, dependencies fully enumerated.
5. **Return** an object of `{ value, action }` or a tuple. Single-value hooks return the value directly.

Reference: `src/hooks/useTheme.ts` — reads `useEnv` + 3 stores + sub-hook `useSafeAreaInsets`, computes `isBwEink`, schedules side effects, returns a helper API.

---

## Four concrete patterns

### Subscribed to a store

```ts
// src/hooks/useTheme.ts (simplified)
const { settings } = useSettingsStore();
const isEink = settings?.globalViewSettings?.isEink;
```

Hook owns the subscription; component just calls `useTheme()`. Don't drill the store into every consumer.

### Wrapping a browser/native API

```ts
// src/hooks/useScreenWakeLock.ts — wraps navigator.wakeLock
// src/hooks/useGamepad.ts — wraps the Gamepad API
// src/hooks/useFileSelector.ts — wraps file picker behind the platform branch
```

The hook is the only place the raw API is touched. Components stay platform-agnostic.

### Cross-store orchestration

When two stores need to coordinate, write a hook that pulls both and exposes a higher-level operation. Example: `useSync` reads sync store + library store, exposes `pull`/`push` operations.

Don't orchestrate across stores inside a component — components should observe state, not coordinate it.

### Cross-boundary feature gate

When a feature flag must be read both **inside React** (components, hooks) and **outside React** (services, helpers, event handlers detached from a render tree), ship it as a **pair**: a plain function plus a thin hook wrapper.

```ts
// src/helpers/export.ts
export const isExportEnabled = (): boolean => false; // future: read from settings

// src/hooks/useExportEnabled.ts
export const useExportEnabled = (): boolean => isExportEnabled();
```

Component code calls `useExportEnabled()`. Service / non-React code calls `isExportEnabled()`. Both resolve to the same single source of truth, so flipping the future implementation (e.g. to `useSettingsStore.settings.exportDisabled`) is a one-file change.

**Don't** expose only a hook — services can't call hooks. **Don't** expose only a plain function — components that use it lose the ESLint `react-hooks/exhaustive-deps` signal when the gate eventually becomes reactive.

**Gate at the caller when the underlying method is shared.** If you're disabling a feature whose service-layer entry point is reused by other callers (e.g. `appService.saveFile` is used by both annotation export AND library backup), do **not** gate inside the service method — you'll silently break the unrelated caller. Gate at the export-specific caller (`handleConfirmExport`), and leave the shared method untouched. Service-side gating is only safe when the method is single-purpose (e.g. `appService.exportBook`).

---

## Effect dependency rules

- **Enumerate every external value** the effect reads. Don't suppress the lint warning.
- **Stable callbacks** via `useCallback` when passed to children that depend on identity (`React.memo`'d).
- **Cleanup is mandatory** for subscriptions, intervals, timeouts, event listeners.
- **Avoid `useEffect` with empty deps for "run once on mount"** when it does I/O — prefer a server-component, a route loader, or a clear hook entrypoint. The empty-deps pattern hides startup work that should be explicit.

### Gotcha: long-lived side effects + inline callback deps

When a hook registers a long-lived side effect (`setInterval`, `addEventListener`, store `subscribe`) keyed on a callback dep, an **inline-created callback** at the call site tears the effect down on every parent render. The interval / listener resets, never reaches its cadence, and the "long-lived" promise quietly breaks.

**Don't**:

```tsx
// caller — `() => pullLibrary()` is a fresh function every render
useScheduledSync(user ? () => pullLibrary() : null);

// hook — re-registers on every callback identity change
export function useScheduledSync(cb: (() => void) | null) {
  useEffect(() => {
    if (!cb) return;
    const id = setInterval(cb, 10 * 60 * 1000);
    return () => clearInterval(id);
  }, [cb]); // ← rebuilt every render → setInterval never fires
}
```

**Do**: stabilise the callback inside the hook via a ref, and key the effect on a stable boolean (or other primitive) instead:

```tsx
export function useScheduledSync(cb: (() => void) | null) {
  const cbRef = useRef(cb);
  useEffect(() => {
    cbRef.current = cb;
  }, [cb]);

  const enabled = cb !== null;
  useEffect(() => {
    if (!enabled) return;
    const trigger = () => cbRef.current?.();
    const id = setInterval(trigger, 10 * 60 * 1000);
    return () => clearInterval(id);
  }, [enabled]); // ← effect only re-runs when on/off flips
}
```

This pattern frees callers from needing `useCallback` and keeps the contract simple. Apply to any hook that owns long-lived side effects: schedulers, websocket subscriptions, event-bus listeners, debouncers.

---

## Hydration-safe hooks

For Next.js App Router, hooks that depend on `window`/`document`/locale/clipboard/etc. must guard against SSR or only run after mount:

```tsx
const [isMounted, setIsMounted] = useState(false);
useEffect(() => {
  setIsMounted(true);
}, []);
if (!isMounted) return null; // or a placeholder matching server output
```

This is the pattern in `src/app/auth/page.tsx`. Without it, hydration mismatches scramble the tree.

---

## Forbidden hook patterns

| Anti-pattern                                         | Why                                            | Use instead                                                    |
| ---------------------------------------------------- | ---------------------------------------------- | -------------------------------------------------------------- |
| Calling a hook inside a condition or loop            | Breaks Rules of Hooks.                         | Move the condition inside the hook body.                       |
| Returning a giant object with 20 fields              | Coupling — components re-render on any change. | Return separate hooks or selectors keyed to specific concerns. |
| `useEffect` that triggers `setState` of derived data | Causes extra render.                           | `useMemo` or compute in render.                                |
| Polling with `setInterval` for state changes         | Wasteful.                                      | Subscribe to the store or event.                               |
| Direct DOM manipulation (`document.body.style.X`)    | Side effect outside React.                     | Encapsulate in a hook, return cleanup.                         |

---

## Testing hooks

Hooks are tested via `@testing-library/react`'s `renderHook` against jsdom. Mock the stores/contexts they depend on. See `src/__tests__/` for examples.

Test the **return shape and side effects**, not the internals. If your test asserts "`useEffect` ran twice", you're testing React, not your hook.
