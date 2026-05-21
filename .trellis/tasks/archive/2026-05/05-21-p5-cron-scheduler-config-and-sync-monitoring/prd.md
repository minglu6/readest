# P5: Cron scheduler config + sync monitoring

## Goal

Phase 5 (final) of admin→Supabase books sync (plan B). MVP P1-P4 已完成功能 + 生命周期闭环；P5 把它变成可生产部署的服务：(a) cron 调度配置（让 sync-tick 60s 自动触发），(b) 结构化日志（便于聚合），(c) 监控 endpoint（DLQ 行数 / 近期 metrics）让 ops 能 health check。

## Discovered constraints

- Admin app: Next.js 16 + node runtime（无 Vercel/Cloudflare config 文件，部署形态未定）
- P2 cron endpoint：POST /api/admin/sync-tick + Bearer CRON_SECRET
- P4 backfill endpoint：POST /api/admin/sync-user-backfill 同 auth
- console.log 现状：`[syncWorker] tick {metrics}` 等 free-form text，不利于日志聚合
- DLQ：admin sync_dlq 表存失败 pair + retry_count

## Design Decisions (按推荐已定)

### D1. Cron config deliverables

部署形态多元，**提供三种 reference**，user 按实际部署选用：

1. **`vercel.json`** 在 apps/readest-admin/ 加 crons 字段（标准 Vercel cron 60s 触发 POST /api/admin/sync-tick）
2. **`apps/readest-admin/docs/CRON.md`** 文档化三种方式：
   - Vercel cron（用 1 的 config）
   - systemd timer + curl（Linux 服务器部署）
   - Kubernetes CronJob YAML 示例
3. CRON_SECRET 配置说明 + 安全建议（rotate + scope）

### D2. 结构化日志

把 syncWorker 内所有 `console.log('[syncWorker] tick', metrics)` 形式改为 `console.log(JSON.stringify({ level: 'info', module: 'syncWorker', action: 'tick', metrics, ts: new Date().toISOString() }))`。这样：

- 日志聚合工具（Datadog / Grafana Loki / Cloudwatch）能 parse
- ops 可 grep 特定 action / level
- 不改业务逻辑

新增 helper `apps/readest-admin/src/libs/syncLogger.ts`：

```ts
type Level = 'info' | 'warn' | 'error';
export function logSyncEvent(level: Level, action: string, payload: Record<string, unknown>): void {
  const line = { level, module: 'syncWorker', action, ts: new Date().toISOString(), ...payload };
  if (level === 'error') console.error(JSON.stringify(line));
  else if (level === 'warn') console.warn(JSON.stringify(line));
  else console.log(JSON.stringify(line));
}
```

替换所有 syncWorker.ts + syncTrigger.ts 内 console.log/console.error 为 `logSyncEvent(...)`。

### D3. Monitoring endpoint

新增 `GET /api/admin/sync-stats`:

- Bearer CRON_SECRET auth（复用）
- Return:

```json
{
  "ok": true,
  "now": "2026-05-21T...",
  "syncLog": { "total": 123 },
  "syncDlq": {
    "total": 5,
    "byRetryCount": { "1": 2, "2": 2, "3": 1 },
    "oldestCreatedAt": "...",
    "terminalCount": 1
  },
  "lastTickMetrics": null
}
```

`terminalCount` = retry_count >= 3 行数（人工干预 backlog）。

P5 不持久化 last tick metrics（worker 内存级，重启丢；后续如要持久化可加 `sync_metrics_history` 表 — out of scope）。`lastTickMetrics` always null in P5; field reserved for future.

### D4. DLQ alerting

不在 P5 实现真告警系统（PagerDuty / Sentry / 钉钉），仅：

- 在 `sync-stats` 输出 terminalCount
- 文档化阈值建议（>10 持续 5 min → alert）
- 提供 shell 一行实例：`watch -n 60 'curl -s ... | jq .syncDlq.terminalCount'`

### D5. Out of scope flags

- 真告警接入（Sentry / 钉钉 webhook）
- Metrics 持久化历史表
- 分布式 cron（多实例 lock）
- Worker pool / 分页（大规模 > 10k pairs）

## Requirements

1. `apps/readest-admin/vercel.json` (new) — crons 字段每 60s POST /api/admin/sync-tick
2. `apps/readest-admin/docs/CRON.md` (new) — 三种部署模式 + CRON_SECRET 配置 + 验证步骤
3. `apps/readest-admin/src/libs/syncLogger.ts` (new) — structured logSyncEvent helper
4. `apps/readest-admin/src/libs/syncWorker.ts` — 替换所有 console.log/error 为 logSyncEvent
5. `apps/readest-admin/src/libs/syncTrigger.ts` — 同上
6. `apps/readest-admin/src/app/api/admin/sync-stats/route.ts` (new) — GET endpoint
7. 单测：
   - syncLogger.ts 3 测（info/warn/error 各输出 JSON 到对应 console）
   - sync-stats route 4 测（401/200 with DLQ rows/200 empty/500 db throw）
   - syncWorker / syncTrigger 现有测试可能因为 console mock 形式变化需小更新

## Acceptance Criteria

- [ ] AC-1 vercel.json crons 60s schedule 正确
- [ ] AC-2 CRON.md 含 Vercel / systemd / k8s 三种部署示范 + CRON_SECRET 配置
- [ ] AC-3 logSyncEvent 输出 JSON line + level 路由到 console.log/warn/error
- [ ] AC-4 syncWorker.ts + syncTrigger.ts 全部 console 调用走 logSyncEvent
- [ ] AC-5 GET /api/admin/sync-stats 返回 syncLog/syncDlq 统计 + 401/500 paths
- [ ] AC-6 主 session curl 实测 /api/admin/sync-stats 401 path
- [ ] AC-7 lint/typecheck/测试全过

## Definition of Done

- AC 全过
- 主 session curl 实测 401 path

## Out of Scope

- 真告警接入
- Metrics 持久化
- 分布式 cron lock
- 大规模分页

## Technical Approach

### vercel.json

```json
{
  "crons": [{ "path": "/api/admin/sync-tick", "schedule": "*/1 * * * *" }]
}
```

注：Vercel cron 用 cron syntax 不带秒；最细到分钟。若需 60s 级 schedule 改用外部 cron（CRON.md 说明）。Vercel cron 自动带 `Authorization: Bearer ${CRON_SECRET}` 当 `CRON_SECRET` 在 env 时（Vercel 内置）。

### CRON.md 结构

```md
# Sync Worker Cron Setup

## Option A: Vercel (recommended for cloud deploys)

...

## Option B: systemd timer (Linux servers)

[/etc/systemd/system/readest-sync.service + .timer 示例]

## Option C: Kubernetes CronJob

[yaml 示例]

## Verifying

curl + sync-stats endpoint
```

### syncLogger.ts

如 D2 段。3 个 console 路由。

### sync-stats endpoint

```ts
export async function GET(req: NextRequest) {
  const auth = req.headers.get('authorization') ?? '';
  const cronSecret = process.env['CRON_SECRET'];
  if (!cronSecret)
    return NextResponse.json({ error: 'CRON_SECRET not configured' }, { status: 500 });
  if (auth !== `Bearer ${cronSecret}`)
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    const db = getDb();
    const [syncLogTotal] = await db.select({ count: sql<number>`count(*)::int` }).from(syncLog);
    const dlqRows = await db
      .select({
        retryCount: syncDlq.retryCount,
        createdAt: syncDlq.createdAt,
      })
      .from(syncDlq);
    const byRetryCount: Record<string, number> = {};
    let oldestCreatedAt: string | null = null;
    let terminalCount = 0;
    for (const r of dlqRows) {
      byRetryCount[r.retryCount] = (byRetryCount[r.retryCount] ?? 0) + 1;
      if (r.retryCount >= 3) terminalCount++;
      const ts = r.createdAt.toISOString();
      if (!oldestCreatedAt || ts < oldestCreatedAt) oldestCreatedAt = ts;
    }
    return NextResponse.json({
      ok: true,
      now: new Date().toISOString(),
      syncLog: { total: syncLogTotal?.count ?? 0 },
      syncDlq: { total: dlqRows.length, byRetryCount, oldestCreatedAt, terminalCount },
      lastTickMetrics: null,
    });
  } catch (err) {
    return NextResponse.json({ ok: false, error: String(err) }, { status: 500 });
  }
}
```

### syncWorker / syncTrigger 替换

每个 `console.log(...)` / `console.error(...)` → `logSyncEvent(level, action, payload)`。

- `console.log('[syncWorker] tick', metrics)` → `logSyncEvent('info', 'tick', { metrics })`
- `console.error('[syncTrigger] runSyncTick failed', err)` → `logSyncEvent('error', 'runSyncTickFailed', { bookId, error: String(err) })`

需要更新现有 syncWorker / syncTrigger / route 测试，如果它们直接 spy console.log/error 期望旧格式 string 参数，改为 expect JSON 串 contains `"action":"tick"` 之类。

## Decision (ADR-lite)

**Context**: P5 收尾 plan B，从功能完成升级到可生产化部署。

**Decision**:

- Cron config 提供 3 种 reference，不绑定一个平台
- 日志走 JSON line + level，便于聚合
- 监控用 pull-based endpoint，按需查询
- 不接真告警系统（独立 task）

**Consequences**:

- ✅ 可移植到 Vercel / 自建 server / k8s
- ✅ ops 能 grep/聚合
- ✅ Health check 一个 curl 就够
- ⚠️ Vercel cron 最细分钟，若需 60s 级须外部 scheduler
- ⚠️ logSyncEvent 替换会触发现有测试更新 console spy 期望

## Technical Notes

- 关键文件 admin: syncWorker.ts (console 替换), syncTrigger.ts (同), 新 syncLogger.ts / sync-stats route / vercel.json / docs/CRON.md
- drizzle aggregate: `import { sql } from 'drizzle-orm'`
- 测试已经 mock console；改用 `vi.spyOn(console, 'log')` + parse JSON 后断言 payload
