# @readest/readest-admin

Backend skeleton for the Sungrow enterprise library (Trellis task P0-2).

This is the storage + API + OPDS feed handler used by **all** P1/P2/P3 tasks.
It runs on Next.js 16 App Router (fullstack), backed by Postgres + MinIO via
`infra/admin/docker-compose.yml`.

> **No admin UI yet.** Everything below uses `curl`. Admin UI lands in P1.

## What's in this app

| Concern       | Module                                              |
| ------------- | --------------------------------------------------- |
| Mock auth     | `src/libs/auth.ts` (single source of truth)         |
| OPDS 2.0 JSON | `src/libs/opds.ts`                                  |
| S3 / MinIO    | `src/libs/storage.ts` (presigned URLs, 5-min TTL)   |
| DB schema     | `src/db/schema.ts` (4 tables, Drizzle)              |
| Books CRUD    | `src/libs/books.ts`                                 |
| Routes        | `src/app/api/admin/books/*` and `src/app/opds/v1/*` |
| Migrations    | `src/db/migrations/*` + `db:migrate`                |

### Critical contract: `getUserPermissions`

`getUserPermissions(userCode)` in `src/libs/auth.ts` is the **only** function
that changes when P1 swaps the mock for iSungrow SSO. Routes never read
`MOCK_USERS` directly; they import `resolveUserFromRequest` / `getUserPermissions`
from `auth.ts`. The visibility filter (`filterBooksForUser`, `bookVisibleToUser`)
is also defined once here and reused by every place that needs it.

## Quick start

```bash
# 1. Start Postgres + MinIO + bucket
docker compose -f infra/admin/docker-compose.yml up -d

# 2. Migrate
cp apps/readest-admin/.env.example apps/readest-admin/.env
pnpm --filter @readest/readest-admin db:migrate

# 3. Dev server (port 3001)
pnpm --filter @readest/readest-admin dev

# 4. End-to-end smoke (in another shell)
apps/readest-admin/scripts/e2e.sh
```

## API summary

All endpoints require `X-Mock-User: <userCode>` where `userCode` is one of:

| User    | Roles         | Departments | Max secrecy |
| ------- | ------------- | ----------- | ----------- |
| `admin` | `SUPER_ADMIN` | `['*']`     | 3           |
| `alice` | `NORMAL_USER` | `['HR']`    | 1           |
| `bob`   | `NORMAL_USER` | `['ENG']`   | 2           |

Missing header → 401. Unknown user → 401.

### Upload

```bash
curl -X POST http://localhost:3001/api/admin/books \
  -H "X-Mock-User: admin" \
  -F "file=@/path/to/book.pdf" \
  -F "title=Sample" \
  -F "departments=HR,ENG" \
  -F "secrecy_level=1"
```

- Only `SUPER_ADMIN` may upload.
- Hash dedupe: re-uploading the same file returns the existing row
  (HTTP 200, `created: false`).

### List (admin)

```bash
curl http://localhost:3001/api/admin/books -H "X-Mock-User: admin"
```

### OPDS feed (user-filtered)

```bash
curl http://localhost:3001/opds/v1/feed -H "X-Mock-User: alice" | jq .
```

### Acquisition (302 → presigned MinIO URL)

```bash
curl -L http://localhost:3001/opds/v1/books/<book-id>/file \
  -H "X-Mock-User: alice" \
  -o downloaded.pdf
```

## Subscribing from a SunReader client

Use SunReader's "Add OPDS catalog" with a custom header:

```
URL: http://localhost:3001/opds/v1/feed
Header: X-Mock-User: admin
```

## Migration workflow

```bash
# Generate a new migration after editing schema.ts
pnpm --filter @readest/readest-admin db:generate

# Apply to your local DB
pnpm --filter @readest/readest-admin db:migrate

# Inspect DB through drizzle-kit studio
pnpm --filter @readest/readest-admin db:studio
```

## UI design system (SGTP)

This app follows the **SGTP UI Design Spec v3.3** — see
`.trellis/spec/readest-admin/frontend/` for the full ruleset (tokens,
buttons, forms, tables, page patterns, workflow rules, AI generation).

### Single source of truth

The hex values in `.trellis/spec/readest-admin/frontend/tokens.md` are the
**canonical source**. They are mirrored in:

- `tailwind.config.ts` — every `theme.colors.*` key matches a token name +
  hex in `tokens.md` exactly
- `apps/readest-app/src/styles/themes.ts` — the `sungrow` theme's `primary`
  hex (`#FF9233`)

Changing any hex requires updating all three places in the same commit. See
`.trellis/spec/guides/cross-layer-thinking-guide.md` for the contract
checklist.

### Using tokens in components

Tailwind classes pick up the SGTP tokens by **name**:

```tsx
// SGTP brand primary (#FF9233) on white surface (#FFFFFF)
<button className='bg-primary text-surface'>Save</button>

// Card on the canonical neutral surface
<div className='rounded-lg bg-surface p-card text-text-primary'>...</div>

// Status tag — SGTP §8.8 "Processing"
<span className='rounded-sm bg-[#ECF4FE] px-2 text-processing text-body-sm'>
  Processing
</span>
```

The first atomic component — `src/components/Button.tsx` (filled-primary +
outlined-secondary, medium size) — is documented in
`.trellis/spec/readest-admin/frontend/buttons-icons.md`.

## Test layout

```
src/__tests__/
  libs/                # Pure unit tests — no DB / no MinIO
    auth.test.ts       # getUserPermissions, filterBooksForUser, resolveUserFromRequest
    opds.test.ts       # serializeOPDSFeed shape
    hash.test.ts       # sha256Hex
  components/          # React component tests (jsdom)
    Button.test.tsx    # SGTP §7 filled-primary + outlined-secondary
  integration/         # Skipped when E2E_DATABASE_URL is unset
    e2e.test.ts        # createBookIfNew → list → filter → serialize round-trip
```

```bash
# Unit tests (always run)
pnpm --filter @readest/readest-admin test:run

# Integration tests (requires docker compose up + db:migrate)
E2E_DATABASE_URL=postgres://readest_admin:readest_admin@localhost:5433/readest_admin \
  pnpm --filter @readest/readest-admin test:run -- src/__tests__/integration
```

## File-download policy (presigned vs streaming)

MVP uses **presigned URLs** with a 5-minute TTL (`S3_PRESIGN_TTL`):

- Server validates auth + visibility, then 302s to `S3_PUBLIC_ENDPOINT/<key>?signed=…`
- Lower memory pressure than streaming a 100MB PDF through Node
- Browser handles the actual file download natively
- The TTL is short enough that a leaked redirect URL is low risk

Trade-off: the presigned host (MinIO) is briefly exposed to the user. For
true zero-trust we'd need server-side streaming and that's listed in P4-2
(DRM / watermark). For P0-2 the presigned-URL approach is sufficient.

## What's deliberately not here

Per PRD:

- iSungrow SSO (P0-1)
- Admin UI (P1-3)
- Audit log writes (table exists, P1 wires it up)
- Conversion worker (P3-1) — `conversion_jobs` table exists, no worker code
- Client-side changes (P2-1/P2-2)
- DRM / watermark / screenshot protection (P4-2)
