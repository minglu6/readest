# Page Patterns (SGTP §5, §10, §11)

> Layout grid, CRUD page modes, and form section / field layout rules.

---

## 5 Layout grid & spacing

- Page-level padding: **24px**
- Block / section spacing: **16px**
- Card inner padding: **24px**
- Form field vertical spacing: **16px**
- Label-to-control spacing: **8px**
- Icon-to-text spacing: **8px**

### 5.1 Layout principles

- Page content is carried by **cards**
- Modules at the same hierarchy share the same vertical rhythm
- Different functional areas MUST be separated by an explicit section title or
  spacing
- A single page MUST NOT mix different main layout densities

---

## 10 CRUD page modes

### 10.1 Page-mode mapping

| Action         | Page mode           |
| -------------- | ------------------- |
| Create         | Full-page form      |
| Edit           | Full-page form      |
| Detail (view)  | Read-only full page |
| Sub-table edit | Right-side drawer   |

### 10.2 Create page

- Full-form layout
- May contain sub-table sections
- Bottom action bar is **fixed**

### 10.3 Edit page

- Same structure as Create
- May contain read-only fields, auto-generated fields, and editable fields
- Sub-tables may be edited inline or in a drawer

### 10.4 Detail page

- Pure display mode
- Section order matches the Edit page exactly
- Fields render as text values, **never as input control shells**

### 10.5 Detail page floating button

If the detail page has a floating button, it MUST:

- Be fixed on the **right** side of the detail page
- Appear **only** on the detail page
- Open a **side drawer** on click
- Drawer content is pure display

---

## 11 Form sections & field layout

1. Form pages default to a **Web 4-column grid** layout.
2. Forms are sectioned by business meaning. **Every section MUST have a clear
   title**, displayed as a full-width horizontal title bar.
3. Within a page, section order follows: **core info first, supporting info
   next, detail info last**.
4. Required fields, auto-generated fields, and create-immutable fields SHOULD
   be placed at the **front** of their section.
5. Default field layout: **label above, control below** (vertical). Do **not**
   use the "label on the left, control on the right" horizontal style.
6. Default field width: **1 column**. Long-input scenarios may use 2 columns.
   Long text, remarks, descriptions, sub-tables, and attachments MUST occupy
   the **full row**.
7. Within a section, field layout MUST stay consistent — no mixing densities
   inside one block.
8. Logically related fields MUST be adjacent — no scattering across rows /
   sections.
9. Read-only / auto-generated / editable fields may be mixed in a row, but
   the control state MUST visually distinguish them.
10. Sub-tables are **independent sections**, never mixed with base fields.
11. Sub-table sections default to **full-width**. A section-specific action
    bar may appear above the sub-table.
12. **Right-side drawer** edit forms use a **single-column** layout — they do
    NOT inherit the page's 4-column layout.
13. Detail pages are pure display — section order matches Edit, but fields
    render as text only, not input shells.
14. When a page has multiple form sections, vertical spacing and title style
    MUST be uniform across sections.
15. When a page has few fields, layout may collapse to **2 columns**. A single
    page MUST NOT mix 2-column and 4-column main forms.
16. The **bottom action bar** is always fixed and shows: cancel / stash /
    save / confirm (subset as appropriate).
