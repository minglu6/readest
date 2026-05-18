# Tables (SGTP §8)

> Standard B-end data table — header, rows, alignment, action column,
> selection, pagination, and status tags.

---

## 8.1 Table page structure

A standard table page contains, top-to-bottom:

1. Filter area
2. Action area
3. Table area
4. Pagination area

---

## 8.2 Header rules

- Single-row header height: **44px**
- Two-row header height: **64px**
- Header background: `#F2F3F7`
- Header text: `#5D6879`
- Header font-size: **14px**
- Header divider: `#E1E1EA`
- **No sorting** (out of scope — see §8.9)
- Checkbox column and serial-number column are **left-fixed**
- Action column is **right-fixed**
- Column widths are draggable

---

## 8.3 Row rules

- Single-line row height: **54px**
- Two-line row height: **72px**
- Three-line row height: **90px**
- Each cell shows at most **3 lines**; overflow truncates with `...`
- Default row background: `#FFFFFF`
- Default row text: `#353D50`
- Hover row background: `#F9F9FB`
- Hover link text: `#2F54EB`
- Body font-size: **14px**
- Row divider: `#F1F1F1`

---

## 8.4 Alignment

- Text columns: **left** aligned
- Number columns: **left** aligned
- Status columns: **center** aligned
- Date columns: **left** aligned

---

## 8.5 Action column

- Standard action icon order: **detail → edit → copy → delete**
- Number of icons is not capped
- Disabled icon: **25% opacity**
- Tooltip text changes with the icon's semantic, but style stays consistent
- Action icons follow the **table action icon** rules in
  [`buttons-icons.md` §6.3](./buttons-icons.md)

---

## 8.6 Selection & batch operations

- Supported: select-all / invert / page-only-select-all
- Batch action buttons appear **only when the page explicitly requires them**

---

## 8.7 Pagination

- Pagination is **right-bottom fixed**
- Supports "jump to page N"
- Default page size: **10**

---

## 8.8 Status tags

All status tags share:

- Height: **24px**
- Radius: **4px**
- Font: **14px**
- Horizontal padding: **8px**

### Waiting / Pending

- Text: `#FFAD0D`
- Background: `#FFF9EC`

### Processing / In progress

- Text: `#2F80EB`
- Background: `#ECF4FE`

### Success / Done

- Text: `#47B881`
- Background: `#E9F6F0`

### Failure / Error / Warning

- Text: `#F64C4C`
- Background: `#FFF0E5`

### Cancelled

- Text: `#999999`
- Background: `#EDEFF4`

---

## 8.9 Not currently defined

The following are deferred — do NOT improvise; ask for spec when needed:

- empty state
- loading state
- error state
- header sorting
- header filtering (per-column filter dropdown)
