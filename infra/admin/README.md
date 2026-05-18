# infra/admin — Postgres + MinIO

Local infrastructure for the `@readest/readest-admin` app.

## What this gives you

- **Postgres 16** on host port `5433` (container port `5432`).
- **MinIO** S3-compatible storage on host port `9000` (API) and `9001` (web console).
- A one-shot init job (`minio-init`) that creates the `readest-admin` bucket if it doesn't exist.

Default credentials are baked into `docker-compose.yml`. To override, copy
`.env.example` to `.env` in this folder.

## Quick start

```bash
# From repo root
docker compose -f infra/admin/docker-compose.yml up -d

# Verify
docker compose -f infra/admin/docker-compose.yml ps

# Postgres
psql postgres://readest_admin:readest_admin@localhost:5433/readest_admin -c "\dt"

# MinIO console
open http://localhost:9001  # user/pass: readest_admin / readest_admin_secret
```

## Shutdown

```bash
# Stop containers (keep data volumes)
docker compose -f infra/admin/docker-compose.yml down

# Stop and delete data volumes (NUKE — wipes Postgres + MinIO data)
docker compose -f infra/admin/docker-compose.yml down -v
```

## Data volumes

Two named volumes are created:

| Volume          | Mounted at                 | Holds                        |
| --------------- | -------------------------- | ---------------------------- |
| `postgres-data` | `/var/lib/postgresql/data` | All Postgres databases / WAL |
| `minio-data`    | `/data`                    | MinIO buckets (object files) |

These survive container restarts. They're managed by Docker (not bind-mounted
to the host) so they don't pollute the repo working tree.

## Default credentials

| Service  | Username        | Password               | Port (host) |
| -------- | --------------- | ---------------------- | ----------- |
| Postgres | `readest_admin` | `readest_admin`        | `5433`      |
| MinIO    | `readest_admin` | `readest_admin_secret` | `9000/9001` |

Defaults are intentionally weak — only suitable for local dev. Override via
`.env` before exposing on a real network.
