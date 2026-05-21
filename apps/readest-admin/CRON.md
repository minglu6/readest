# Sync Worker Cron Setup

The admin app fans out books from admin Postgres into the user-side Supabase
`books` table via a cron-driven endpoint:

```
POST /api/admin/sync-tick
Authorization: Bearer ${CRON_SECRET}
```

The endpoint is idempotent (skips pairs already in `sync_log`) and owns its
own DLQ retry policy, so over-firing is cheap. Under-firing simply delays
fan-out by one tick (60s). The schedule below targets a 60s cadence — adjust
the threshold to your environment if needed.

This document covers three deployment shapes. Pick the one that matches
where you actually host the admin app.

---

## CRON_SECRET configuration

All three options share the same auth model: a Bearer token in the
`Authorization` header that the route compares against `process.env.CRON_SECRET`.

Generate a high-entropy secret once:

```bash
openssl rand -base64 32
```

Then set `CRON_SECRET` in the admin app's runtime environment. **Do not
commit it to the repo** — `.env.local`, Vercel project env vars, k8s
`Secret` / `SealedSecret`, or your secret manager of choice.

### Security suggestions

- **Rotate quarterly.** Update both the env var and the scheduler config in
  the same window. The route will start returning 401 for the old token the
  moment the env value changes.
- **Scope it.** This secret only authenticates `/api/admin/sync-tick`,
  `/api/admin/sync-user-backfill`, and `/api/admin/sync-stats`. Don't reuse
  it for other services.
- **Limit who can read it.** Vercel team members with "Sensitive
  Environment Variables" access; in k8s, RBAC-restrict the `Secret`.

---

## Option A: Vercel (recommended for cloud deploys)

The repo ships an `apps/readest-admin/vercel.json` with:

```json
{
  "$schema": "https://openapi.vercel.sh/vercel.json",
  "crons": [{ "path": "/api/admin/sync-tick", "schedule": "*/1 * * * *" }]
}
```

- Schedule syntax is standard 5-field cron (minute granularity). `*/1 * * * *`
  fires every minute, which matches the worker's 60s DLQ cooldown.
- When `CRON_SECRET` is set in the project's env vars, Vercel automatically
  injects `Authorization: Bearer ${CRON_SECRET}` on cron-triggered calls —
  no extra config needed.
- Cron invocations show up in Vercel's "Crons" tab with response code + body
  for debugging.

### Setup

1. Add `CRON_SECRET` to **Project → Settings → Environment Variables**
   (Production, Preview, Development as needed).
2. Redeploy (env-var changes don't take effect until the next deploy).
3. Verify in the Crons tab: the first scheduled run should appear within
   a minute with a `200` status.

> **Cron resolution note.** Vercel cron is minute-granularity. If you need
> sub-minute scheduling, run the worker from an external scheduler instead
> (see Option B or C) and disable the Vercel cron entry.

---

## Option B: systemd timer (Linux servers)

Use this when the admin app runs on your own VM / dedicated server. The
schedule lives in a `.timer` unit, the curl call lives in a `.service` unit.

`/etc/systemd/system/readest-sync.service`:

```ini
[Unit]
Description=Readest admin sync tick
After=network.target

[Service]
Type=oneshot
EnvironmentFile=/etc/readest/sync.env
ExecStart=/usr/bin/curl -sS -X POST \
  -H "Authorization: Bearer ${CRON_SECRET}" \
  http://localhost:3001/api/admin/sync-tick
```

`/etc/systemd/system/readest-sync.timer`:

```ini
[Unit]
Description=Run Readest admin sync tick every minute

[Timer]
OnBootSec=30s
OnUnitActiveSec=60s
AccuracySec=5s
Unit=readest-sync.service

[Install]
WantedBy=timers.target
```

`/etc/readest/sync.env` (mode `0640`, owned by root or the systemd user):

```
CRON_SECRET=<paste the same secret your admin app reads>
```

### Setup

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now readest-sync.timer
sudo systemctl list-timers readest-sync.timer
```

Check recent runs:

```bash
journalctl -u readest-sync.service --since "10 min ago"
```

---

## Option C: Kubernetes CronJob

Use this when the admin app runs in a k8s cluster. The CronJob fires a
short-lived pod that curls the in-cluster service.

```yaml
apiVersion: batch/v1
kind: CronJob
metadata:
  name: readest-sync-tick
  namespace: readest
spec:
  schedule: '*/1 * * * *'
  concurrencyPolicy: Forbid
  successfulJobsHistoryLimit: 1
  failedJobsHistoryLimit: 3
  jobTemplate:
    spec:
      backoffLimit: 0
      template:
        spec:
          restartPolicy: Never
          containers:
            - name: sync-tick
              image: curlimages/curl:8.10.1
              env:
                - name: CRON_SECRET
                  valueFrom:
                    secretKeyRef:
                      name: readest-admin
                      key: cron-secret
              command:
                - sh
                - -c
                - >-
                  curl -sS -X POST
                  -H "Authorization: Bearer $CRON_SECRET"
                  http://readest-admin.readest.svc.cluster.local:3001/api/admin/sync-tick
```

Apply with:

```bash
kubectl apply -f readest-sync-cronjob.yaml
kubectl -n readest get cronjobs
kubectl -n readest logs -l job-name=readest-sync-tick-<run-id>
```

`concurrencyPolicy: Forbid` prevents overlapping invocations if a single
tick takes longer than a minute (e.g. during DLQ backlog drain).

---

## Verifying

Once the scheduler is wired up, use the read-only stats endpoint to confirm
the worker is making progress:

```bash
curl -sS \
  -H "Authorization: Bearer $CRON_SECRET" \
  http://localhost:3001/api/admin/sync-stats | jq .
```

A healthy response looks like:

```json
{
  "ok": true,
  "now": "2026-05-21T12:00:00.000Z",
  "syncLog": { "total": 1342 },
  "syncDlq": {
    "total": 0,
    "byRetryCount": {},
    "oldestCreatedAt": null,
    "terminalCount": 0
  },
  "lastTickMetrics": null
}
```

Indicators to watch:

| Field                     | Meaning                                               | Threshold                                                                 |
| ------------------------- | ----------------------------------------------------- | ------------------------------------------------------------------------- |
| `syncLog.total`           | Pairs successfully fanned out (monotonic over time)   | Should grow with new books / users; flat for hours = scheduler not firing |
| `syncDlq.total`           | Pairs currently failing                               | Spikes during Supabase outages; should drain back to 0 within a few ticks |
| `syncDlq.terminalCount`   | Pairs at `retry_count >= 3` — need human intervention | **Alert when > 10 sustained for 5 min**                                   |
| `syncDlq.oldestCreatedAt` | Age of oldest DLQ row                                 | > 1 hour suggests a stuck failure mode (Supabase auth, schema drift)      |

`lastTickMetrics` is reserved for a future enhancement (persisted tick
history table). In P5 it is always `null`.

### Quick health-check one-liner

For a no-frills "is the worker alive" probe you can run from a workstation
or a bash alias:

```bash
watch -n 60 'curl -sS -H "Authorization: Bearer $CRON_SECRET" \
  http://localhost:3001/api/admin/sync-stats | jq .syncDlq.terminalCount'
```

### Alerting suggestion

Real alerting integration (Sentry, PagerDuty, 钉钉 webhook) is intentionally
out of scope for P5. If you want a minimum-viable alert today, route the
above curl through your existing monitoring system and trigger when the
value crosses the threshold above. A future task will replace this with a
push-based integration.
