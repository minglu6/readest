# foliate-js (backend)

> **N/A — foliate-js is frontend-only.**

This `backend/` directory exists because the trellis scaffolding generates symmetric `frontend/` + `backend/` folders by default. foliate-js has no backend component: it's a pure-JS, browser-side rendering engine that runs inside the Readest reader frame.

For all foliate-js conventions, see [frontend/index.md](../frontend/index.md).

If you find yourself writing "backend foliate-js code", reconsider — the right home is almost certainly `apps/readest-app/src-tauri/` (native bridges) or `apps/readest-app/src/services/` (TS glue).
