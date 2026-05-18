# Component Guidelines

The authoritative design language is in `apps/readest-app/DESIGN.md` — read it before writing new UI. This spec captures the engineering conventions that make that design language work.

---

## Function components only

All components are function components written in TypeScript. No class components. Files use `.tsx`.

```tsx
type SomePanelProps = {
  bookKey: string;
  onClose?: () => void;
};

export const SomePanel = ({ bookKey, onClose }: SomePanelProps) => {
  // ...
};
```

- **Props named `<ComponentName>Props`**, declared as `type` directly above the component (interface is fine too — `type` lets you compose unions cleanly).
- **`export const` over `export default`** for named imports (most components in `src/components/` follow this).
- **Co-locate prop types**; do not pull them into a separate `types.ts`.

---

## Two layers of primitives

### `src/components/primitives/` — generic atoms

shadcn-inspired primitives: button, dialog, dropdown-menu, hover-card, input, input-group, select, separator, textarea, tooltip, command, collapsible, button-group. Imported via `@/components/ui/*` alias. **Don't fork these per feature** — extend them.

### `src/components/settings/primitives/` — Adwaita boxed-list chassis

The settings UI is built on these. Use them instead of inlining the chassis classes:

| Primitive                                   | Use for                                                                                                                                                               |
| ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `<BoxedList title=... data-setting-id=...>` | Container card (auto-applies `eink-bordered` + `divide-base-200`). DESIGN.md §5.                                                                                      |
| `<SettingsRow>`                             | Title + suffix row. Default `min-h-14`.                                                                                                                               |
| `<SettingsSwitchRow>`                       | Title + toggle row. Defaults to daisyui `toggle` size. **Don't downsize to `toggle-sm` inside a boxed list** (looks orphaned).                                        |
| `<SettingsSelect>`                          | Title + select row.                                                                                                                                                   |
| `<NavigationRow>`                           | Title + chevron, for nav into sub-pages.                                                                                                                              |
| `<SectionTitle>`                            | Group header above a `<BoxedList>`.                                                                                                                                   |
| `<SettingLabel>`                            | Wraps the row title; applies `font-medium` for cased scripts, plain weight for caseless (CJK / Arabic / Hebrew / Indic / Thai). Don't inline `<span>` for row titles. |
| `<Tips>`                                    | View-tier callout (gray box with info icon).                                                                                                                          |
| `<SubPageHeader>`                           | Sub-page top bar. Always pass `description=` per DESIGN.md §2.9.                                                                                                      |

If a third settings panel needs the same pattern as two existing ones, extract a primitive — don't copy-paste.

---

## Surface tiers (DESIGN.md §3)

| Tier       | Token                                | Border                                     |
| ---------- | ------------------------------------ | ------------------------------------------ |
| **Window** | `bg-base-200`                        | None                                       |
| **View**   | `bg-base-100/60` or `bg-base-200/40` | None or `border-base-200/60`               |
| **Card**   | `bg-base-100`                        | `border border-base-200` + `eink-bordered` |

Use these terms in code comments and PR descriptions. Daisyui tokens stay literal; the semantic tier comes from naming.

---

## Action vocabulary (DESIGN.md §4)

Pick by role, not appearance. **One Accent CTA per surface, maximum.**

| Archetype         | Class                                                                                         | When                                                                              |
| ----------------- | --------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| **Accent CTA**    | `btn btn-primary`                                                                             | The single primary action. Submit, "Open Book", "Sign In". Earned, not decorated. |
| **Suggested**     | `btn btn-neutral`                                                                             | Rare — multiple equal actions, one recommended.                                   |
| **Flat**          | `btn btn-ghost` or hand-rolled hover-lift                                                     | Most secondary buttons. The default.                                              |
| **Pill / Ghost**  | `btn btn-ghost btn-circle h-8 min-h-8 w-8 p-0`                                                | Toolbar / header icon buttons.                                                    |
| **Destructive**   | `text-error` on the icon, button stays ghost; in confirm modals only, `btn-error` is allowed. | Delete / remove.                                                                  |
| **ListExtension** | The full pattern in DESIGN.md §4.6 — match the parent card's surface.                         | "+ add another row to this list". **Do not** use `btn-outline btn-primary`.       |

---

## E-ink survival (REQUIRED)

Every new bordered surface gets `eink-bordered`. Every primary action gets `btn-primary`. Don't use shadow or color alone to convey hierarchy. The conventions in `src/styles/globals.css` automatically apply when `[data-eink='true']` is on the html.

Self-test: toggle Settings → Misc → E-ink. If the CTA is no longer obvious, the hierarchy is broken — fix it before merge.

---

## RTL via logical properties (REQUIRED)

DESIGN.md §2.8. Direction-bound utilities (`pl-*`, `ml-*`, `text-left`, `border-l`, `rounded-l-*`, absolute `left-*`) are banned. Use logical equivalents (`ps-*`, `ms-*`, `text-start`, `border-s`, `rounded-s-*`, `start-*`). `flex` direction is auto-flipped by the browser — you only need to worry about edges (padding/margin/border/radius/absolute positioning).

Grep before merge: `\b(pl|pr|ml|mr|left-|right-|text-left|text-right|border-l|border-r|rounded-l|rounded-r)-`. Any hit that isn't a deliberate LTR-only glyph case (rare) needs fixing.

---

## Title + description on every panel (REQUIRED — DESIGN.md §2.9)

Every settings panel and sub-page opens with:

1. **Title** — `text-lg font-semibold tracking-tight`, either `<h2>` (top-level) or via `<SubPageHeader parentLabel currentLabel />` (sub-page).
2. **One-line description** — `text-sm text-base-content/70 leading-relaxed`.

Skip only when the breadcrumb already says everything (rare).

---

## Typography inheritance — don't hardcode `text-sm` on row labels

`.settings-content` sets 14px on desktop, 16px on mobile. Tailwind's `text-sm` / `text-xs` are rem-based and **break the mobile bump**. Inherit by default:

- Primary labels: no font-size class. Use `<SettingLabel>`.
- Secondary text: `text-[0.85em]` (proportional).
- Form controls (`input`, `select`): add `settings-content` class **directly on the element** (browsers don't inherit font-size onto form controls).
- Section headers: `text-[0.85em] font-semibold uppercase tracking-wider`. For caseless scripts (CJK, Arabic, etc.), bump to `text-[1em]` — `uppercase` is a no-op there.

Full rule in DESIGN.md §5.

---

## Motion

`transition-colors duration-150` by default. No `scale` / `translate` / `rotate` unless the motion IS the message (chevron rotation on expand = fine; hover-scale on a button = not fine). Transforms break e-ink and feel gimmicky.

---

## Cross-platform branching

Components must not contain ad-hoc platform checks. Pull the difference up to `getNativeAppService()` or wrap it in a hook:

```tsx
// ✗ Wrong
const isTauri = typeof window !== 'undefined' && '__TAURI__' in window;

// ✓ Right
const { appService } = useEnv();
if (appService.isMobile) { ... }
```

`useEnv()` is the consumer of `EnvContext`, which holds the platform-appropriate `NativeAppService`.

---

## State boundary inside a component

- **Local state** (form fields, hover, expanded toggles): `useState` / `useReducer`.
- **Cross-component shared state**: Zustand store from `src/store/`. See [state-management.md](./state-management.md).
- **Auth, env, sync session**: React Context from `src/context/`.
- **Server state in Next.js App Router**: prefer Server Components for read-only data. Use `'use client'` only when the component owns interactivity, refs, or store subscriptions.

When in doubt, lift to a store. Component-local state that "leaks" via lifted props three or more levels deep is a smell.
