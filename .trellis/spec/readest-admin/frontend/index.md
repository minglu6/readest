# readest-admin Frontend Design Spec (SGTP)

> **Source of truth**: `docs/sungrow_sgtp_ui_design_specification_v3.3_zh_final.md`
>
> This directory contains the SGTP B-end administration UI specification adopted
> for `apps/readest-admin`. All admin UI development (P1-3 and beyond) MUST
> follow this spec.

---

## Scope

These rules apply to **`apps/readest-admin` only**. The main reader app
(`apps/readest-app`) keeps its native reading experience and does NOT adopt
the SGTP layout / forms / tables rules. The only thing shared between admin
and the main app is the brand primary color (`#FF9233`).

---

## Guidelines Index

| Guide                                 | Description                                                                 | SGTP §       |
| ------------------------------------- | --------------------------------------------------------------------------- | ------------ |
| [Tokens](./tokens.md)                 | Colors, typography, spacing, radius, shadow                                 | §3           |
| [Buttons & Icons](./buttons-icons.md) | Button types, sizes, states; icon rules                                     | §6-7         |
| [Forms](./forms.md)                   | Input / Select / Checkbox / Switch / DatePicker / Radio / Textarea / Upload | §9           |
| [Tables](./tables.md)                 | Table layout, header, rows, pagination, status tags                         | §8           |
| [Page Patterns](./page-patterns.md)   | Layout grid, CRUD page modes, form section rules                            | §5, §10, §11 |
| [Workflow Rules](./workflow-rules.md) | Field validation, operation flow, permissions, default ops                  | §12-16       |
| [AI Generation](./ai-generation.md)   | Fallback principles, Claude Code generation order, undefined items          | §4, §17-19   |

---

## Global Design Principles (SGTP §2)

### 1. Component-first

Reuse the existing tokens, components, states and interaction patterns defined
in this spec. **Do not invent new visual language.**

### 2. Consistency-first

The same kind of page / component / state MUST share the same visual hierarchy,
color, spacing, and interaction.

### 3. Data-driven

This is a B-end admin system. Visual decoration only serves information
recognition — it must not dominate the data.

### 4. Defined rules only

Colors, font sizes, radius, shadow, spacing, and state styles MUST come from
this spec. **Do not temporarily extend or invent values.**

### 5. No button shadow

**All buttons** (filled, outlined, text, icon) MUST NOT have any shadow,
box-shadow, or hover-shadow. Button state is expressed via border / fill /
text-color / existing interaction-color changes only.

### 6. No guessing on undefined items

When a component / page mode / interaction rule is not defined, first apply
the fallback principles in [`ai-generation.md`](./ai-generation.md). If still
undecidable, request supplementary design assets — **do not guess**.

---

## Single Source of Truth (cross-layer contract)

The hex values in [`tokens.md`](./tokens.md) are the **canonical source** for:

- `apps/readest-admin/tailwind.config.ts` — every `theme.colors.*` key MUST
  match the token name and hex in `tokens.md` exactly
- `apps/readest-app/src/styles/themes.ts` — the `sungrow` theme's `primary`
  hex MUST match `tokens.md`'s `primary` token

If you change any hex in `tokens.md`, you MUST update the matching value in
the consumer files in the same commit. See
`.trellis/spec/guides/cross-layer-thinking-guide.md` for the contract guide.

---

## Claude Code Generation Order (SGTP §17)

When generating a new page or component, evaluate in this order:

1. **Page type** — list / detail / form / dashboard / drawer / modal
2. **Page mode** — create / edit / read-only / sub-table edit
3. **Base components** — buttons / icons / tables / form controls / tags
4. **Page layout** — sections, columns, hierarchy
5. **Interaction flow** — save, stash, back, delete, import, export
6. **Permissions & states** — enabled / disabled / read-only / non-deletable
7. **Fallback rules** — for any undefined item, use the closest-semantic
   already-defined spec entry

### Generation requirements

- Use **only** the rules defined in this spec
- Do NOT invent new visual tokens
- Do NOT mix inconsistent component states on a single page
- Do NOT change the overall admin look-and-feel
- Do NOT guess new interactions to fill local rule gaps

---

## Final Constraint (SGTP §19)

If a future page needs a rule not covered in this spec, Claude Code MUST NOT
guess. First apply the fallback principles, then request supplementary design
spec or existing screenshots before generating.

---

**Language**: All admin spec documentation is written in **English**, with SGTP
section references preserved for traceability back to the Chinese source.
