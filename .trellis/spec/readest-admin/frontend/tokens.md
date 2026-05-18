# Design Tokens (SGTP §3)

> Single source of truth for colors, typography, spacing, radius and shadow.
> Consumed by `apps/readest-admin/tailwind.config.ts` and
> (for `primary` only) by `apps/readest-app/src/styles/themes.ts`'s `sungrow`
> theme.

---

## 3.1 Color System

> Tokens are listed as `<token-name>: <hex>`. The token name is the canonical
> key — it MUST be used verbatim in Tailwind config. Do not mix or omit.

### Brand colors

- `primary`: `#FF9233`
- `primary-light`: `#FFF7F0`
- `primary-dark`: `#F27300`

#### Brand state aliases (filled-primary button — SGTP §7.4)

These are **not new visual values** — they are the SGTP §7.4 filled-primary
button hover / active / disabled fills, exposed as named Tailwind aliases so
component code can read `hover:bg-primary-hover` instead of inlining the hex.
The hexes are byte-identical to the per-state values in
[`buttons-icons.md`](./buttons-icons.md) §7.4.

- `primary-hover`: `#FFA859` (mirrors filled-primary hover)
- `primary-active`: `#FF891F` (mirrors filled-primary active)
- `primary-disabled`: `#FFDDBF` (mirrors filled-primary disabled)

Do **not** use these aliases for non-button surfaces — if a non-button needs
the same tint, prefer `#FFA859` etc. as an arbitrary value with a comment
explaining why, or extend the token vocabulary here first.

### Neutral colors

- `text-primary`: `#383F4C`
- `text-secondary`: `#6B6B6B`
- `text-disabled`: `#757E8A`
- `text-disabled-light`: `#C4CBD4`
- `text-tip`: `#A0AEC0`
- `background`: `#F2F4F8`
- `surface`: `#FFFFFF`
- `border`: `#E1E1EA`
- `border-light`: `#F1F1F1`
- `border-dark`: `#C3C3D5`
- `table-head-background`: `#F2F3F7`
- `divider`: `#F2F2F0`

### Functional colors

- `success`: `#47B881`
- `default`: `#999999`
- `warning`: `#FFAD0D`
- `error`: `#F64C4C`
- `processing`: `#2F54EB`

---

## 3.2 Typography

### Font families

- Chinese: **system default**
- English: **Montserrat**
- Other languages: **Noto Sans**

> Note: The admin app currently uses `system-ui, sans-serif` as a placeholder;
> Montserrat / Noto Sans loading is a follow-up for P1-3.

### Type scale

| Token       | Size | Weight | Line-height |
| ----------- | ---- | ------ | ----------- |
| `heading-1` | 30px | 700    | 1.2         |
| `heading-2` | 24px | 700    | 1.3         |
| `heading-3` | 20px | 600    | 1.35        |
| `heading-4` | 16px | 600    | 1.4         |
| `body`      | 15px | 400    | 1.6         |
| `body-sm`   | 14px | 400    | 1.6         |
| `caption`   | 12px | 400    | 1.5         |

### Font-weight constraints

- **Allowed**: 400 / 500 / 600 / 700
- **Forbidden**: 300 / 800 / 900
- **Body content** MUST NOT use weight ≥ 600

---

## 3.3 Spacing (8pt Grid)

### Global rule

All spacing MUST be a multiple of 8pt.

- **Forbidden values**: 10 / 14 / 18 / 22 px (any non-multiple-of-8)

### Page layout spacing

- Page-level padding: **24px**
- Block / section spacing: **16px**
- Card inner padding: **24px**
- Form field vertical spacing: **16px**
- Label-to-control spacing: **8px**
- Icon-to-text spacing: **8px**

---

## 3.4 Radius & Shadow

### Radius

- Allowed values: **4px / 6px / 8px**
- Use **stable, few, unified** radius values
- Do NOT mix many radius values on the same page

### Shadow

- Default card: lightweight shadow only
- **No** multi-layer shadow on a normal card
- **No** colored shadow
- **No** shadow on any button (see [`buttons-icons.md`](./buttons-icons.md))

---

## Cross-layer contract

The hex values above are mirrored in:

- `apps/readest-admin/tailwind.config.ts` (full token set)
- `apps/readest-app/src/styles/themes.ts` `sungrow` theme — see below

If you change any hex here, update those files in the same commit.

### `apps/readest-app` `sungrow` theme mapping

The main reader app reuses just **two** SGTP hexes for its `sungrow` theme:

| Reader theme slot      | SGTP token              | Hex       |
| ---------------------- | ----------------------- | --------- |
| `colors.light.primary` | `primary` (brand)       | `#FF9233` |
| `colors.dark.primary`  | `primary-hover` (alias) | `#FFA859` |

**Why the dark slot reuses the `primary-hover` hex** — the SGTP spec defines
only one canonical primary (#FF9233). For the reader app's dark mode, we
deliberately stay **inside** the SGTP palette rather than invent a new color,
and the §7.4 hover hex (`#FFA859`) is the next-brightest in-palette tone that
reads well on a dark background. This is a one-time mapping for the dark
theme; it does **not** mean `primary-hover` is a generic "dark primary"
token. Treat it as a reused hex value, not a renamed token.
