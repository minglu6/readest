# Buttons & Icons (SGTP §6-7)

> Buttons MUST have no shadow. Icons follow line-icon style with strict color
> rules per role.

---

## 6 Icons

### 6.1 Base drawing

- Design grid: **48 × 48 px**
- Style: **line / outline**
- Stroke width: **3px**
- Line endpoints: prefer **square** (right-angle) caps
- Line corner radius: **2px** or **4px** allowed
- Form principle: each icon should keep one break-point; drop it only when
  recognition suffers

### 6.2 Usage sizes

- Menu icons: **20 × 20 px**
- Table action icons: **24 × 24 px**
- Button-internal icons: **16 × 16 px**

### 6.3 Colors

#### Menu icons

- Default color: `#333333`
- Selected color: **two-color rule** — `#333333` + `#FF7900`

#### Table action icons

- Default: `#61666B`
- Hover: `#FF7900`
- Selected: `#FF9233`
- Disabled: `#C4CBD4`

#### Button-internal icons

- Color follows the parent button's text color (defined per button type)

### 6.4 Table action icon state

When a table action icon is in `hover` or `selected` state:

- Show a background block
- Block size: **32 × 32 px**
- Block fill: `#FFF1E5`
- Block radius: **6px**
- Hover shows a tooltip

Default state has **no** background block.

### 6.5 Icon button rules

- Click area equals the button area
- Standard structure: **icon first, text second**
- Do **not** use tooltip on icon buttons
- Icon buttons are allowed **only** in table action columns when used
  standalone (icon-only buttons)

### 6.6 Icon categories

- Menu
- Action
- Other (search, filter, button-internal, etc.)

---

## 7 Buttons

### 7.1 Button types

Three families:

- **Filled** button
- **Outlined** button
- **Text** button

Each family supports:

- Pure text
- Icon + text
- Dropdown caret + text

### 7.2 Button sizes

#### Mini

- Height: **24px**
- Radius: **4px**
- Horizontal padding: **4px**
- Icon-text gap: **4px**
- Min width: **44px**

#### Small

- Height: **28px**
- Radius: **4px**
- Horizontal padding: **8px**
- Icon-text gap: **4px**
- Min width: **48px**

#### Medium (default)

- Height: **32px**
- Radius: **6px**
- Horizontal padding: **16px**
- Icon-text gap: **6px**
- Min width: **56px**

#### Large

- Height: **36px**
- Radius: **6px**
- Horizontal padding: **24px**
- Icon-text gap: **8px**
- Min width: **72px**

### 7.3 Button states

All buttons share four states:

- `default`
- `hover`
- `active`
- `disabled`

### 7.4 Button colors

#### Filled — primary

- Default fill: `#FF9233`
- Hover fill: `#FFA859`
- Active fill: `#FF891F`
- Disabled fill: `#FFDDBF`
- Text (all states): `#FFFFFF`

#### Outlined — secondary

- Border default: `#E1E1EA`
- Border hover: `#E1E1EA`
- Border active: `#C3C3D5`
- Border disabled: `#E1E1EA`
- Fill default: `#FFFFFF`
- Fill hover: `#F9F9FB`
- Fill active: `#F2F3F7`
- Fill disabled: `#F1F2F4`
- Text default / hover / active: `#353D50`
- Text disabled: `#C4CBD4`

#### Outlined — primary

- Border default: `#FF9233`
- Border hover: `#FFA859`
- Border active: `#FF891F`
- Border disabled: `#FFDDBF`
- Fill default: `#FFFFFF`
- Fill hover: `#FFFAF5`
- Fill active: `#FFF1E5`
- Fill disabled: `#FFFFFF`
- Text default: `#FF9233`
- Text hover: `#FFA859`
- Text active: `#FF891F`
- Text disabled: `#FFDDBF`

#### Text — secondary

- Text default / hover / active: `#353D50`
- Text disabled: `#C4CBD4`
- Fill default: none
- Fill hover: `#F9F9FB`
- Fill active: `#F2F3F7`
- Fill disabled: none

#### Text — primary

- Text default: `#FF9233`
- Text hover: `#FFA859`
- Text active: `#FF891F`
- Text disabled: `#FFDDBF`
- Fill default: none
- Fill hover: `#FFFAF5`
- Fill active: `#FFF1E5`
- Fill disabled: none

### 7.5 Layout rules

- Small / medium button gap: **8px**
- Large button gap: **12px**
- **At most one** primary button per functional level — all others MUST be
  secondary (outlined or text)
- Icon-only buttons are allowed only in table action columns
- **No shadow** on any button — no `box-shadow`, no hover shadow, no shadow
  spread. Button state is expressed via border / fill / text-color and the
  hover/active colors above.
