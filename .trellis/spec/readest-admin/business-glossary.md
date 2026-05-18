# readest-admin Business Glossary

> **Single source of truth** for business-domain enumerations exposed by the
> Sungrow enterprise library admin UI.
>
> The **code-layer** mirror is `apps/readest-admin/src/libs/business.ts`. The
> two MUST stay in lockstep: a value listed here that has no code counterpart
> is unimplemented; a constant in `business.ts` without a row in this table
> is a contract violation.

---

## Scope

This file enumerates **business** vocabulary — what the company calls things —
not visual tokens (`tokens.md`) or interaction rules (`page-patterns.md`).

Anything that:

1. Appears in a Chinese label in the admin UI, AND
2. Has a stable, discrete value set,

belongs here. Examples: secrecy levels, departments, user roles, book
categories.

Anything that does NOT belong here:

- Visual / typography tokens — see `frontend/tokens.md`
- Layout rules / page modes — see `frontend/page-patterns.md`
- Form / table / button styles — see `frontend/*.md`
- Free-form labels (page titles, button text, "暂无数据") — those stay
  alongside the components that own them

---

## Contract with the code layer

Every section below maps to an exported `as const` array in
`apps/readest-admin/src/libs/business.ts`. UI components MUST import from
that file rather than hardcoding the Chinese label.

A grep `apps/readest-admin/src/` for any Chinese label listed in this file —
**excluding** `libs/business.ts` itself — MUST return zero hits. The lint /
review step relies on this property to detect drift.

---

## 1. Secrecy levels (`SECRECY_LEVELS`)

The enterprise library applies a 4-tier secrecy classification. Each book row
in `book_metadata.secrecy_level` stores the integer `value`; the UI surfaces
the Chinese `label`.

| value | label | en        | meaning                                    |
| ----- | ----- | --------- | ------------------------------------------ |
| `0`   | 公开  | public    | Visible to everyone with reading rights    |
| `1`   | 一般  | general   | Light access control, broad audience       |
| `2`   | 重要  | important | Limited audience, requires explicit grant  |
| `3`   | 核心  | core      | Highest confidentiality, smallest audience |

### Visual mapping

Rendered by `<SecrecyBadge level={value} />`. The component picks **SGTP §3.1
functional colors** to communicate severity (NOT SGTP §8.8 status-tag colors
— those belong to conversion-job state). The mapping below is locked:

| value | label | bg color  | text color |
| ----- | ----- | --------- | ---------- |
| `0`   | 公开  | `#E9F6F0` | `#47B881`  |
| `1`   | 一般  | `#EDEFF4` | `#999999`  |
| `2`   | 重要  | `#FFF9EC` | `#FFAD0D`  |
| `3`   | 核心  | `#FFF0E5` | `#F64C4C`  |

Visual chrome (24px height / 4px radius / 14px / 8px horizontal padding)
matches `tables.md` §8.8 — `<SecrecyBadge>` reuses the same chrome as
`<StatusTag>` but with its **own** semantic palette so the two never collide.

---

## 2. Departments (`DEPARTMENTS`)

Mock department roster used by the BookFormDrawer multi-select and any other
UI surface that needs a deterministic list of department options. The
`value` column stores into `book_metadata.departments` (a `text[]`), and the
wildcard row (`'*'`) indicates "company-wide" — visibility filter in
`auth.ts` already treats `'*'` as a public membership.

| value   | label    | meaning                             |
| ------- | -------- | ----------------------------------- |
| `*`     | 全公司   | Company-wide (no department filter) |
| `HR`    | 人力资源 | Human Resources                     |
| `ENG`   | 工程部   | Engineering                         |
| `PM`    | 项目管理 | Project Management                  |
| `FIN`   | 财务部   | Finance                             |
| `LEGAL` | 法务部   | Legal                               |

When the company's authoritative directory lands (post-P0-1 SSO), this list
is replaced with the canonical roster — UI components do **not** change.

---

## 3. (Reserved) User roles — `USER_ROLES`

`SUPER_ADMIN` / `NORMAL_USER` currently live in `libs/auth.ts` as a
narrowing union; once additional roles ship (per upcoming P1 SSO work) they
move here so the UI can render localized role chips.

---

## 4. Book categories (`BOOK_CATEGORIES`)

Coarse content classification used by the BookFormDrawer category select.
Mirrors the buckets mentioned in `schema.ts` plus a fallback `其他`.

| value | label | meaning                       |
| ----- | ----- | ----------------------------- |
| 刊物  | 刊物  | Periodicals / serials         |
| 读物  | 读物  | General reading               |
| 报告  | 报告  | Reports / internal whitepaper |
| 其他  | 其他  | Catch-all                     |

The `value` is the literal Chinese string written into
`book_metadata.category`. Stored value === label here because the column is
free-form text and the company's existing data already uses Chinese strings.

---

## How to add a new business enum

1. Add the section above (table + visual mapping if relevant).
2. Export an `as const` array in `apps/readest-admin/src/libs/business.ts`.
3. Update the UI component(s) that previously inlined the label to import
   from `libs/business.ts`.
4. Verify the grep contract: every Chinese label in this file appears only
   inside `libs/business.ts` within `apps/readest-admin/src/`.
