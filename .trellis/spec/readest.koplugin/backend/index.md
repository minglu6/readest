# readest.koplugin Backend (Sync / Storage / Auth)

> A KOReader plugin's "backend" is the non-UI Lua code: sync orchestration, auth, API clients, local storage. All runs in-process on the e-ink device.

---

## What this is

The data-flow side of the plugin: talks to Readest's Supabase cloud, manages local SQLite via KOReader's `SQ3` wrapper, debounces sync calls, and reconciles annotations / progress / library entries with the cloud.

This pairs with [frontend/index.md](../frontend/index.md) — the UI side that calls into these modules via `UIManager` widgets.

---

## Module map (key backend files)

| File                       | Role                                                                         |
| -------------------------- | ---------------------------------------------------------------------------- |
| `readestsync.lua`          | Main sync orchestrator — entrypoint for upload / download / debounced calls. |
| `syncauth.lua`             | OAuth + token refresh against Supabase Auth.                                 |
| `syncconfig.lua`           | User settings & defaults.                                                    |
| `syncannotations.lua`      | Annotation reconciliation.                                                   |
| `library/librarystore.lua` | Local library state (DB-backed).                                             |
| `library/cloud_covers.lua` | Cloud cover sync.                                                            |
| `library/syncbooks.lua`    | Book file sync (upload/download).                                            |
| `library/localscanner.lua` | Local filesystem scan for books.                                             |
| `selfupdate.lua`           | Plugin self-update flow.                                                     |
| `readest-sync-api.json`    | Spore API spec for the Readest backend.                                      |

---

## Imports (backend-flavored)

```lua
local logger = require("logger")
local NetworkMgr = require("ui/network/manager")
local socketutil = require("socketutil")
local sha2 = require("ffi/sha2")
local Spore = require("Spore")
```

- **`logger`** — KOReader's standard log emitter. Levels: `dbg`, `info`, `warn`, `err`.
- **`NetworkMgr`** — wraps device WiFi state. Use `NetworkMgr:runWhenOnline(callback)` to defer until connected.
- **`Spore`** — HTTP client / API description framework. `Spore.new_from_spec(...)` loads the JSON spec.
- **`sha2`** — hashing (file content hashing for de-duplication / integrity).

---

## API client pattern

Use Spore's spec-driven client; declare per-app middleware:

```lua
function ReadestSyncClient:init()
    local Spore = require("Spore")
    self.client = Spore.new_from_spec(self.service_spec)

    -- Auth header injection middleware
    package.loaded["Spore.Middleware.ReadestHeaders"] = {}
    require("Spore.Middleware.ReadestHeaders").call = function(args, req)
        req.headers["content-type"] = "application/json"
        req.headers["accept"] = "application/json"
    end
end
```

- One Spore client per service.
- Middleware modules are namespaced (`Spore.Middleware.Readest*`).
- Timeouts come from `socketutil` constants — typically `{5, 10}` seconds.

---

## Sync orchestration

- **Debounce window**: 30 seconds (`API_CALL_DEBOUNCE_DELAY` in `main.lua`). Repeated sync triggers within the window collapse into one network call.
- **Network gating**: use `NetworkMgr:runWhenOnline()` rather than checking `is_online` directly — KOReader queues the callback for when the device reconnects.
- **Reactive**: triggers come from KOReader events (`ReaderReady`, `CloseDocument`, etc.) registered via `onDispatcherRegisterActions` and event handlers on the WidgetContainer.

---

## Settings storage

```lua
self.settings = G_reader_settings:readSetting("readest_sync", self.default_settings)
```

- **`G_reader_settings`** is KOReader's global settings store (JSON-backed).
- Sub-table keyed by plugin name (`"readest_sync"`).
- Provide `default_settings = { ... }` on the class for first-run hydration.

---

## Logging conventions

```lua
logger.dbg("[readestsync] starting sync, last_sync_at=", self.settings.last_sync_at)
logger.info("[readestsync] uploaded", count, "books")
logger.warn("[readestsync] token expired, refreshing")
logger.err("[readestsync] sync failed:", err)
```

- **Prefix log lines with `[readestsync]`** (or the relevant sub-module name) so users grepping their KOReader log can filter to plugin output.
- Don't log access tokens or refresh tokens. Log presence ("token expired") not contents.

---

## Local storage

KOReader provides a SQLite wrapper (`SQ3`) and JSON file APIs. Use:

- **`G_reader_settings`** for small key/value config (under 100KB).
- **JSON file** for moderately sized structured data (per-book metadata).
- **SQLite via `SQ3`** for relational data — covers, library entries, etc. (`librarystore.lua` is the reference).

---

## Anti-patterns

| Anti-pattern                                                  | Why                                  | Use instead                                           |
| ------------------------------------------------------------- | ------------------------------------ | ----------------------------------------------------- |
| Blocking network calls without `NetworkMgr`                   | Hangs UI; offline devices crash.     | Wrap in `NetworkMgr:runWhenOnline()`.                 |
| Logging tokens / passwords / sensitive headers                | KOReader log is a forensic artifact. | Log presence/status, not value.                       |
| Polling for changes with timers                               | E-ink + battery hostile.             | Subscribe to KOReader events (`onReaderReady`, etc.). |
| Synchronous JSON encoding of huge book libraries on UI thread | Slow + freezes UI.                   | Stream / chunk; defer with `UIManager:scheduleIn`.    |
| Hardcoded API URLs                                            | Can't switch staging/production.     | Read from `settings.supabase_url`.                    |
