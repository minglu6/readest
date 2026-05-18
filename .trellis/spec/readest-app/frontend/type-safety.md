# Type Safety

Authoritative rule file: `apps/readest-app/.claude/rules/typescript.md`.

---

## Hard rules

1. **No `any`.** Use `unknown`, generics, or a precise type. Type-check enforces this via tsgo. If `any` is unavoidable (third-party d.ts gap), narrow it immediately at the boundary.
2. **Strict mode is on.** Target ES2022. No implicit any, strict null checks, no fallthrough cases.
3. **Unused vars must be prefixed `_`** (ESLint-configured allowance). Don't leave `// @ts-expect-error` lying around — fix the type or document the upstream limitation.

---

## type vs interface

- **`interface`** for **public data shapes** that other modules import. Examples: `AuthSession`, `Identity`, `BookMeta`, `SystemSettings` (`src/types/`).
- **`type`** for **unions, tuples, mapped types, function signatures, and module-internal aliases**. Examples: `type FontPanelView = 'main-fonts' | 'custom-fonts'` (`src/store/settingsStore.ts`), function prop types in components.

Both are fine — pick by the shape, not the location.

---

## Boundary validation

User input, network responses, file contents → validate at the boundary, then trust the type internally.

```ts
// src/libs/auth/SungrowSSOProvider.ts
const userNo = isString(parsed['userNo']) ? parsed['userNo'] : '';
const identity: Identity = { userCode, userNo, locale, id };
```

`isString` and similar type guards live in `src/utils/misc.ts`. After validation, the value is typed and the rest of the function trusts it. Don't re-validate at every call.

---

## Generics over `any`

When a function should accept multiple shapes, parameterize:

```ts
// src/utils/bridge.ts
export async function isSyncKeychainAvailable(): Promise<SyncKeychainAvailableResponse> {
  return invoke<SyncKeychainAvailableResponse>('plugin:native-bridge|is_sync_keychain_available');
}
```

`invoke<T>` is generic — every call site picks `T`. No `any`, no per-call assertions.

---

## Discriminated unions for state

Stores and reducer-like state machines use discriminated unions so TypeScript can narrow inside switch arms:

```ts
type AuthState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'authenticated'; session: AuthSession }
  | { status: 'error'; error: string };
```

This is preferable to a flat `{ session: AuthSession | null, error: string | null, loading: boolean }` shape — it makes invalid states unrepresentable.

---

## Environment variables (hard-won)

`NEXT_PUBLIC_*` vars must be accessed via **literal-key bracket** form for Next.js inlining to work reliably in browser bundles:

```ts
// ✓ Right — bracket access with string literal, statically inlined
const baseUrl = process.env['NEXT_PUBLIC_SUNGROW_SSO_BASE_URL'];

// ✗ Wrong — dynamic key, always undefined in browser bundle
const key = 'NEXT_PUBLIC_SUNGROW_SSO_BASE_URL';
const baseUrl = process.env[key];
```

This pattern is used consistently in `src/libs/auth/SungrowSSOProvider.ts` and `src/libs/auth/sungrow-bff.ts`. Replicate it for any new `NEXT_PUBLIC_*` access on the client.

---

## Where types live

| Scope                                                  | Location                                                                               |
| ------------------------------------------------------ | -------------------------------------------------------------------------------------- |
| Cross-module public types (Auth, Book, Settings, etc.) | `src/types/<domain>.ts`                                                                |
| Single-module internal type                            | Inline at top of the file, near where it's used                                        |
| Component prop types                                   | Inline above the component, named `<ComponentName>Props`                               |
| Store state shape                                      | Inline in the store file as `interface <Name>State` (see `src/store/settingsStore.ts`) |

Don't create a `types.ts` at the bottom of every feature folder — that splits the type from its only consumer for no gain. Co-locate.

---

## Type assertions

Avoid `as <Type>` except at boundaries already validated by a runtime check. Prefer narrowing (type guards) over assertion. `as` is an escape hatch — every use is a code-review smell.

```ts
// ✓ Right — narrow with a guard
if (isObject(raw) && isString(raw.userNo)) {
  // raw is now narrowed, no `as` needed
}

// ✗ Wrong — assertion without runtime check
const identity = parsed as Identity;
```
