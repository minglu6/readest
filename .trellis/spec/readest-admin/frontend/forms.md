# Form Controls (SGTP §9)

> Input / Select / Checkbox / Switch / DatePicker / Radio / Radio Button /
> Textarea / Upload — full color and state rules.

---

## 9.1 Input

### Sizes

- Small: **28px** / radius 4px / font 14px
- Medium: **32px** / radius 6px / font 14px
- Large: **36px** / radius 6px / font 14px

### Stroke

- Border width: **1px**

### States

- Default
- Hover
- Focus (`唤醒输入`)
- Typing
- Error
- Disabled
- Completed (value present, not focused)

### Colors

- Default border: `#E1E1EA`
- Default fill: `#FFFFFF`
- Default text: `#A0AEC0`
- Hover border: `#FFC28C`
- Hover fill: `#FFFFFF`
- Hover text: `#A0AEC0`
- Focus border: `#FF9233`
- Focus fill: `#FFFFFF`
- Focus text: `#A0AEC0`
- Focus caret: `#6E7C91`
- Typing border: `#FF9233`
- Typing fill: `#FFFFFF`
- Typing text: `#353D50`
- Typing caret: `#6E7C91`
- Error border: `#F64C4C`
- Error fill: `#FFFFFF`
- Error text: `#353D50`
- Error message text: `#F64C4C`
- Error message font-size: **12px**
- Disabled border: `#E1E1EA`
- Disabled fill: `#F1F2F4`
- Disabled text: `#6E7C91`
- Completed border: `#E1E1EA`
- Completed fill: `#FFFFFF`
- Completed text: `#353D50`

### box-shadow

- Focus: `0px 0px 0px 3px #FFF1E5`
- Typing: `0px 0px 0px 3px #FFF1E5`

### Rules

- After typing completes (blur), border returns to default
- Clear button shown **only** when a value is present
- Clear button style stays consistent across all sizes
- Error message displayed **directly below** the control

---

## 9.2 Select

### Sizes

- Small: **28px** / radius 4px / font 14px
- Medium: **32px** / radius 6px / font 14px
- Large: **36px** / radius 6px / font 14px

### Stroke

- Border width: **1px**

### States

- Default
- Hover
- Active (open / focus)
- Selected
- Error
- Disabled

### Colors

- Default border: `#E1E1EA`
- Default fill: `#FFFFFF`
- Default text: `#A0AEC0`
- Hover border: `#FFC28C`
- Hover fill: `#FFFFFF`
- Hover text: `#A0AEC0`
- Active border: `#FF9233`
- Active fill: `#FFFFFF`
- Active text: `#A0AEC0`
- Active caret: `#6E7C91`
- Selected border: `#E1E1EA`
- Selected fill: `#FFFFFF`
- Selected text: `#353D50`
- Error border: `#F64C4C`
- Error fill: `#FFFFFF`
- Error text: `#353D50`
- Error message text: `#F64C4C`
- Error message font-size: **12px**
- Disabled border: `#E1E1EA`
- Disabled fill: `#F1F2F4`
- Disabled text: `#6E7C91`

### Dropdown panel

- Radius: **8px**
- Font: **14px**
- Default text: `#353D50`
- Hover text: `#FFA859`
- Hover background: `#F2F3F7`
- Selected text: `#FF9233`
- Selected background: `#FFFAF5`
- Disabled text: `#C4CBD4`

### box-shadow

- Active (open / focus): `0px 0px 0px 3px #FFF1E5`
- Dropdown panel: `0px 5px 8px 0px rgba(0, 0, 0, 0.05), 0px 8px 20px 0px rgba(0, 0, 0, 0.1)`

### Rules

- Selected state == "has value, not focused" normal state
- Border returns to default after selection
- Clear button shown **only** when a value is present (if clearable)
- Error message displayed **directly below** the control

---

## 9.3 Checkbox

### Size

- **16 × 16 px**, radius **2.4px**

### Stroke

- Border width: **1.5px**

### States

- Default
- Hover
- Pressed
- Checked
- Indeterminate (partial)
- Disabled (checked)
- Disabled

### Colors

- Default border: `#E1E1EA`
- Default fill: `#FFFFFF`
- Hover border: `#FFC28C`
- Hover fill: `#FFFFFF`
- Pressed border: `#FF9233`
- Pressed fill: `#FFFFFF`
- Checked border: `#FF9233`
- Checked fill: `#FF9233`
- Checked tick: `#FFFFFF`
- Indeterminate border: `#FF9233`
- Indeterminate fill: `#FF9233`
- Indeterminate tick: `#FFFFFF`
- Disabled-checked border: `#FFDDBF`
- Disabled-checked fill: `#FFDDBF`
- Disabled-checked tick: `#FFFFFF`
- Disabled border: `#E1E1EA`
- Disabled fill: `#F1F2F4`

### box-shadow

- Pressed: `0px 0px 0px 3px #FFF1E5`

### Rules

- Indeterminate is used for parent/child cascade, tree select, and partial
  batch selection
- Visual style follows existing tokens above only

---

## 9.4 Switch

### Sizes

- Large: **24px** tall
- Small: **16px** tall

### State combinations

- On / off
- Disabled / enabled
- With or without thumb icon
- With or without thumb content
- Loading

### Colors

- Default track: `#FFEBD9`
- On track: `#FF9233`
- Off track: `#FFD0A6`
- Disabled track: `#F1F2F4`
- Default thumb: `#FFFFFF`
- On thumb: `#FFFFFF`
- Off thumb: `#FFFFFF`
- Disabled thumb: `#FFFFFF`
- Thumb icon: `#FF9233`
- Thumb content: `#FF9233`
- Loading: `#FFD0A6`

### Rules

- Loading state appears **only** when toggling to the on state
- Thumb content may be empty, icon, or text
- The state × size matrix MUST stay internally consistent

---

## 9.5 DatePicker

### Types

- Basic (date)
- Date + time
- Week
- Month
- Year
- Quarter

### Selection modes

- Single
- Range
- Preset range (with shortcut list)

### Input colors

- Default: border `#E1E1EA`, fill `#FFFFFF`, text `#A0AEC0`
- Hover: border `#FFC28C`, fill `#FFFFFF`, text `#A0AEC0`
- Focus: border `#FF9233`, fill `#FFFFFF`, text `#A0AEC0`, caret `#6E7C91`
- Typing: border `#FF9233`, fill `#FFFFFF`, text `#353D50`, caret `#6E7C91`
- Error: border `#F64C4C`, fill `#FFFFFF`, text `#353D50`, message text `#F64C4C` @ 12px
- Disabled: border `#E1E1EA`, fill `#F1F2F4`, text `#6E7C91`
- Completed: border `#E1E1EA`, fill `#FFFFFF`, text `#353D50`
- Input icon: `#61666B`

### Panel colors

- Background: `#FFFFFF`
- Border: `#FFFFFF`
- Divider: `#F1F1F1`
- Default text: `#353D50`
- Hover text: `#353D50`
- Hover background: `#F2F3F7`
- Selected text: `#FF9233`
- Selected background: `#FFFAF5`
- Disabled: `#F1F1F1`

### Preset shortcuts (range mode)

- Default text: `#353D50`
- Hover text: `#353D50`
- Hover background: `#FFFAF5`
- Selected fill: `#FF9233`
- Selected text: `#FFFFFF`

### box-shadow

- Input focus: `0px 0px 0px 3px #FFF1E5`
- Input typing: `0px 0px 0px 3px #FFF1E5`

### Rules

- Panel radius **8px**
- Input style stays consistent across all date-picker types
- Preset range shortcuts appear **only** in the left rail of the dropdown
- May be used in list filters and form fields
- Selection and confirm behavior MUST stay consistent

---

## 9.6 Radio

### Size

- **14 × 14 px**

### Stroke

- Default border: **1px**
- Hover border: **1px**
- Disabled border: **1px**
- Selected border: **10px** (large ring effect)
- Disabled-selected border: **10px**

### States

- Default
- Hover
- Selected
- Disabled
- Disabled-selected

### Colors

- Default text: `#353D50`
- Hover text: `#353D50`
- Selected text: `#353D50`
- Disabled text: `#C4CBD4`
- Disabled-selected text: `#C4CBD4`
- Default dot border: `#C3C3D5`
- Default dot inner: `#FFFFFF`
- Selected dot border: `#FF9233`
- Selected dot inner: `#FFFFFF`
- Hover dot border: `#C3C3D5`
- Hover dot inner: `#FFFFFF`
- Disabled dot border: `#C3C3D5`
- Disabled dot inner: `#FFFFFF`
- Disabled-selected dot border: `#FFEBD9`
- Disabled-selected dot inner: `#FFFFFF`

### Rules

- Radio = dot + text
- Use for few mutually-exclusive options
- Within a group, all radios MUST share the same layout (vertical or horizontal)

---

## 9.7 Radio Button

> Segmented-control style toggle. Use this for compact switches and segmented
> selection — it conveys "switch" more strongly than `Radio`.

### States

- Default
- Hover
- Selected
- Disabled

### Sizes

- Large: **36px** / radius 4px / font 14px
- Medium: **32px** / radius 4px / font 14px
- Small: **28px** / radius 2px / font 14px
- Mini: **24px** / radius 2px / font 12px

### Colors

- Default border: `#F2F3F7`
- Default fill: `#F2F3F7`
- Default text: `#5D6879`
- Hover border: `#F2F3F7`
- Hover fill: `#F2F3F7`
- Hover text: `#353D50`
- Selected border: `#F2F3F7`
- Selected fill: `#FFFFFF`
- Selected text: `#FF9233`
- Disabled border: `#F2F3F7`
- Disabled fill: `#F2F3F7`
- Disabled text: `#C4CBD4`

### Rules

- Options can be laid out side-by-side as a single segment
- Visually emphasizes "toggle" more than `Radio`

---

## 9.8 Textarea

### Size

- Default height: **72px**

### Stroke

- Border width: **1px**

### States

- Default
- Hover
- Focus
- Typing
- Error
- Disabled
- Completed

### Colors

- Default border: `#E1E1EA`
- Default fill: `#FFFFFF`
- Default text: `#A0AEC0`
- Hover border: `#FFC28C`
- Hover fill: `#FFFFFF`
- Hover text: `#A0AEC0`
- Focus border: `#FF9233`
- Focus fill: `#FFFFFF`
- Focus text: `#A0AEC0`
- Focus caret: `#6E7C91`
- Typing border: `#FF9233`
- Typing fill: `#FFFFFF`
- Typing text: `#353D50`
- Typing caret: `#6E7C91`
- Error border: `#F64C4C`
- Error fill: `#FFFFFF`
- Error text: `#353D50`
- Error message text: `#F64C4C`
- Error message font-size: **12px**
- Disabled border: `#E1E1EA`
- Disabled fill: `#F1F2F4`
- Disabled text: `#6E7C91`
- Completed border: `#E1E1EA`
- Completed fill: `#FFFFFF`
- Completed text: `#353D50`

### box-shadow

- Focus: `0px 0px 0px 3px #FFF1E5`
- Typing: `0px 0px 0px 3px #FFF1E5`

### Rules

- Height auto-grows with content while editing
- Character limit: **500** characters
- Character count shown bottom-right: `0/500`
- Error message displayed directly below the control

---

## 9.9 Upload

### Forms

- `picture-card`
- `file list item`
- `trigger` (button-style)

### Stroke

- Border width: **1.5px**

### States

- Default
- Hover
- Uploading
- Success
- Failure
- Disabled
- Uploaded (display after success)

### Colors

#### picture-card

- Default border: `#F1F1F1`
- Default background: `#FCFCFD`
- Hover border: `#E1E1EA`
- Hover background: `#F9F9FB`
- Uploading border: `#F1F1F1`
- Uploading background: `#FFFFFF`
- Progress bar: `#FF9233`
- Error border: `#F87979`
- Error background: `#FFFFFF`
- Error icon: `#F87979`
- Icon color: `#61666B`

#### file list item

- Default text: `#353D50`
- Hover text: `#353D50`
- Hover background: `#F9F9FB`
- Uploading status: `#FF9233`
- Success status: `#47B881`
- Failure status: `#F64C4C`

#### trigger

- Default border: `#F1F1F1`
- Default background: `#FCFCFD`
- Hover border: `#E1E1EA`
- Hover background: `#F9F9FB`
- Default text: `#353D50`
- Hover text: `#353D50`

#### Other

- Preview background: `#FFFFFF`
- Disabled: `#FFFFFF`

### Rules

- Radius **8px**
- Image upload: max **10** files
- Multi-file upload: max **50** files
- Image and multi-file upload MUST share the same visual hierarchy
- Successful upload may show a file list, thumbnail, or tag depending on form
- Failed upload MUST provide a clear failure state and a retry entry
- Drag-and-drop, click-to-upload, delete, and retry interactions MUST use the
  same button and state styles defined in this spec
