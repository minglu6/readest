# AI Generation Rules (SGTP §4, §17-19)

> Fallback principles, Claude Code generation order, undefined-item handling,
> final constraints.

---

## 4 Fallback principles for undefined components

When this spec does **not** explicitly define a component, follow these rules:

1. Prefer the **closest-semantic** already-defined component.
2. If multiple candidates exist, prefer the one with the **simplest
   interaction** and **most conservative visual**.
3. If still no match, fall back to **Ant Design Vue's default semantic**, but
   visuals MUST collapse onto this spec's colors / radius / spacing / font
   tokens.
4. Do NOT temporarily add new colors / font sizes / radius / shadow for an
   undefined component.
5. An undefined component MUST NOT change the page's overall style — it acts
   only as an **extension** of the existing spec.

### 4.1 Fallback examples

- **Number Input** not separately defined → follow `Input` visual rules, just
  with numeric-input behavior.
- **Tree Select** not separately defined → follow `Select` visual rules,
  layered with tree-expansion capability.
- **Tabs** not separately defined → use the most ordinary text-tab style; do
  NOT introduce a new visual hierarchy.

---

## 17 Claude Code generation order

When generating a page, evaluate in this order:

1. **Page type** — list / detail / form / dashboard / drawer / modal
2. **Page mode** — create / edit / read-only / sub-table edit
3. **Base components** — buttons / icons / tables / form controls / tags
4. **Page layout** — sections, columns, hierarchy
5. **Interaction flow** — save, stash, back, delete, import, export
6. **Permissions & states** — enabled / disabled / read-only / non-deletable
7. **Fallback rules** — for undefined items, prefer the closest-semantic
   defined spec entry

### 17.1 Generation requirements

- Use **only** the rules defined in this spec
- Do NOT invent new visual tokens
- Do NOT mix inconsistent component states on a single page
- Do NOT change the overall admin look-and-feel
- Do NOT guess new interactions to fill local rule gaps

---

## 18 Currently undefined items

The following are deferred — when a page needs them, ask for supplementary
spec or screenshots before generating:

- empty state
- loading state
- error state
- header sorting
- header filtering

---

## 19 Final constraint

If a future page needs a rule not covered in this spec, Claude Code MUST NOT
guess. First apply the fallback principles in §4. If still undecidable,
**request supplementary design spec or existing screenshots** before
generating.
