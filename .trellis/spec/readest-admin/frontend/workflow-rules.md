# Workflow Rules (SGTP §12-16)

> Field validation, operation flow, permissions, list-detail linkage, default
> business-object operations.

---

## 12 Field state & validation

### 12.1 Field semantic states

A field MAY be in one of these states:

- Required
- Optional
- Read-only
- Auto-generated
- Computed (linked from other fields)
- Create-immutable

### 12.2 Validation rules

- Error message position: **directly below** the control
- Required / format / length / range errors MUST display an explicit message
- Validation copy MUST be concise, clear, and actionable

### 12.3 State principles

- Across create / edit / detail pages, the same field MUST keep the same
  semantic state
- The visible state MUST be distinguishable via control or text style
- Auto-generated and read-only fields MUST NOT visually pretend to be editable

---

## 13 Operation flow

1. **Save / cancel / back / save-and-continue-create**: navigate away on
   success.
2. **Stash / delete / batch-delete**: remain on the current page on success.
3. **Delete** MUST require a second confirmation; the confirm copy MUST
   include the target object name and the irreversibility warning.
4. **Import / Export** buttons live in the list page action bar and SHOULD be
   at the same level as the **Create** button.
5. After a successful import, the list refreshes **and preserves** the
   current filter conditions.
6. After a successful export, show a success toast only — do NOT change the
   current page state.
7. On save failure: per-field errors render directly below the field; global
   errors render as a **toast**.

---

## 14 Permissions & states

Row state ≠ row capability — they are independent dimensions.

| State       | Default capability |
| ----------- | ------------------ |
| In progress | Editable           |
| Completed   | Read-only          |
| Cancelled   | Cannot delete      |

### 14.1 Important note

A row showing "Completed" does **not** automatically mean the row is purely
read-only. Whether it can be edited / deleted / exported is governed by the
**page business rule**, not the displayed status.

---

## 15 List ↔ detail linkage

When navigating from a list to a detail and back:

- Filter conditions MUST be preserved
- Pagination position MUST be preserved
- Selection state MUST be preserved
- On return from detail, the list MUST scroll back to the original position

---

## 16 Default operation set for a business object

### 16.1 Default supported operations

- Create
- Edit
- Delete
- Import
- Export

### 16.2 Optional extensions

- Copy
- View log
- Comment
- Linked data
