# readest.koplugin Frontend (KOReader UI Widgets)

> A KOReader plugin written in Lua. UI is built on KOReader's widget framework (`ui/widget/`).

---

## What this is

`apps/readest.koplugin/` ships Readest functionality to KOReader-compatible devices (Kobo, Kindle, PocketBook, reMarkable). The plugin's "frontend" is the on-device UI: menus, dialogs, library views.

This is **not** a web UI — there is no React, no DOM, no Tailwind. KOReader provides a Lua-based widget framework.

---

## Source layout

```
apps/readest.koplugin/
├── main.lua                 # plugin entrypoint (ReadestSync WidgetContainer)
├── _meta.lua                # plugin metadata (name, version, description)
├── i18n.lua                 # i18n wrapper
├── readestsync.lua          # sync orchestration
├── syncauth.lua             # authentication
├── syncconfig.lua           # settings dialog
├── syncannotations.lua      # annotation sync
├── selfupdate.lua           # self-update flow
├── library/                 # library view (cover grid, paint, items)
│   ├── librarywidget.lua    # main library view widget
│   ├── libraryviewmenu.lua  # library menu
│   ├── libraryitem.lua      # per-book row/cell
│   ├── librarystore.lua     # local library state
│   ├── cloud_covers.lua     # cloud cover sync
│   ├── coverprovider.lua    # cover image resolution
│   ├── localscanner.lua     # local file scanner
│   └── ...
├── locales/                 # .po translations
├── icons/                   # plugin icons
└── scripts/                 # i18n / build scripts
```

---

## Widget conventions

### Standard imports

```lua
local Dispatcher = require("dispatcher")
local InfoMessage = require("ui/widget/infomessage")
local KeyValuePage = require("ui/widget/keyvaluepage")
local WidgetContainer = require("ui/widget/container/widgetcontainer")
local NetworkMgr = require("ui/network/manager")
local UIManager = require("ui/uimanager")
local logger = require("logger")
local _ = require("i18n")
```

Common widgets:

| Widget            | Use for                                         |
| ----------------- | ----------------------------------------------- |
| `InfoMessage`     | Toast-style transient message.                  |
| `ConfirmBox`      | Yes/no confirmation.                            |
| `KeyValuePage`    | Read-only key/value display (e.g. sync status). |
| `InputDialog`     | Text input.                                     |
| `Menu`            | Standard scrollable menu.                       |
| `WidgetContainer` | Base class for plugins / composite widgets.     |

### Class declaration pattern

```lua
local ReadestSync = WidgetContainer:new{
    name = "readest",
    title = _("Readest"),
    settings = nil,
}

function ReadestSync:init()
    -- one-time setup, runs when plugin is loaded
    self.ui.menu:registerToMainMenu(self)
end
```

- **`Class:new{...}`** for the widget definition.
- **`:init()`** is the lifecycle hook.
- **Method receiver `:`** means implicit `self`; **function declaration `.`** means static.
- **Member access `self.field`**.

### Showing UI

UI is presented via `UIManager:show(widget)`. Don't call `widget:paint()` directly.

```lua
UIManager:show(InfoMessage:new{
    text = _("Sync complete"),
    timeout = 2,
})
```

### Dispatcher actions (gestures, quick menu)

Register actions in `onDispatcherRegisterActions()` so they show up in FileManager → Settings → Taps and gestures. Reader-only actions still fire only when a document opens; FileManager-only actions need `general = true`.

```lua
function ReadestSync:onDispatcherRegisterActions()
    Dispatcher:registerAction("readest_open_library",
        { category = "none", event = "OpenReadestLibrary", title = _("Readest Library"), general = true }
    )
end
```

---

## i18n

All user-facing strings go through `_("...")`. Source `.po` files live in `locales/<lang>/`. Extraction script: `scripts/extract-i18n.js` (run via `pnpm i18n-koplugin` per `apps/readest-app/.claude/skills/i18n-koplugin`).

```lua
local _ = require("i18n")
UIManager:show(InfoMessage:new{ text = _("Sync complete") })
```

**Never concatenate translated strings manually.** Use `ffi/util.template`:

```lua
local T = require("ffi/util").template
local msg = T(_("Synced %1 books"), count)
```

---

## E-ink reality

KOReader runs almost exclusively on e-ink devices. The constraints:

- **No animations.** Refresh is slow; transitions look broken.
- **Page-mode refresh**. After a UI change, KOReader manages the refresh — don't trigger extra repaints.
- **High contrast.** Use the framework's default styling; don't introduce custom colors that disappear on monochrome screens.
- **Touch targets must be large.** Devices have stylus + thumb input; small icons are unusable.

If you need a flashy interaction, you're probably solving the wrong problem for this audience.

---

## Anti-patterns

| Anti-pattern                                          | Why                                     | Use instead                                                                           |
| ----------------------------------------------------- | --------------------------------------- | ------------------------------------------------------------------------------------- |
| Calling `widget:paint()` directly                     | Bypasses UIManager scheduling.          | `UIManager:show(widget)`.                                                             |
| String concatenation for i18n (`_("Hello ") .. name`) | Word order varies by language.          | `T(_("Hello %1"), name)`.                                                             |
| Long-running synchronous work on the main thread      | UI freezes; e-ink refresh queues block. | Use `NetworkMgr:runWhenOnline()` + callbacks, or schedule via `UIManager:scheduleIn`. |
| Custom colors / shadows / gradients                   | Invisible on e-ink.                     | Use the framework's font weight + spacing conventions.                                |
| Hardcoded strings                                     | No i18n.                                | Wrap in `_("...")` and extract.                                                       |
