# P2: Sync worker core + sync_log + sync_dlq + cron endpoint

## Goal

实现方案 B 的 Phase 2：把 admin Postgres 的 books 按 `book_metadata.departments` × Supabase `user_registry` 展开 fan-out 到 Supabase `books` 表，让 user 端 sync 能拉到 admin 上传的真实书。

## Discovered constraints (auto-context)

### Admin app 现状

- **未连接 Supabase**：`apps/readest-admin/.env.example` 只有 `DATABASE_URL`（admin Postgres）+ MinIO + iSungrow SSO，**无 SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY**
- 用 Drizzle ORM + `db.transaction(async (tx) => {})` pattern（参考 `libs/books.ts:41`）
- API route 用 Next.js App Router `route.ts` + `runtime = 'nodejs'`
- 已有 `resolveUserFromRequest` 处理 admin auth + `writeAudit` audit_log pattern

### Supabase books 表完整 schema

来自 `apps/readest-app/src/utils/transform.ts:66-105 transformBookToDB`：

```
user_id (text PK part) | book_hash (text PK part) | meta_hash | format | title | author |
group_id | group_name | tags | progress | reading_status | source_title | metadata (jsonb) |
created_at | updated_at | deleted_at | uploaded_at
```

PK = `(user_id, book_hash)`（来自 sync.ts:319 `upsertRecords('books', ['book_hash'], ...)` + `onConflict: ['user_id', ...primaryKeys]`）

### User registry (P1 deliverable, 已上线)

Supabase `user_registry` table: `user_no PK / user_code / departments text[] / locale / first_seen_at / last_seen_at`

## Design Decisions (按推荐已定，不询问)

### D1. Admin → Supabase 连接

**选 D**：admin app `.env` 加 `SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY` + 新建 `apps/readest-admin/src/libs/supabaseAdmin.ts`（镜像 readest-app `src/utils/supabaseAdmin.ts` pattern）。理由：worker 在 admin app 内最简；admin 已有 server-only env 文件结构。

### D2. Cron endpoint auth

**Bearer `CRON_SECRET`**：endpoint 校验 `Authorization: Bearer ${process.env.CRON_SECRET}`。env 加 `CRON_SECRET` 占位（生产时换强随机）。理由：标准 Vercel/Cloudflare cron 模式；不依赖管理员登录。

### D3. Department expansion 数据源

Worker 直接 supabaseAdmin 读 `user_registry`：

```ts
const { data: users } = await supabaseAdmin.from('user_registry').select('user_no, departments');
```

然后内存 filter 按 book.metadata.departments：

- 如果 book.metadata.departments == null → 跳过（无可见范围）
- 如果包含 `'*'` → 所有 user
- 否则 → user.departments && book.metadata.departments 有交集 + user.departments 含 `'*'` 也算（admin 等）

### D4. `sync_log` schema (admin Postgres)

```sql
CREATE TABLE IF NOT EXISTS sync_log (
  book_id uuid NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  user_no text NOT NULL,
  synced_at timestamptz NOT NULL DEFAULT now(),
  status text NOT NULL DEFAULT 'ok',
  PRIMARY KEY (book_id, user_no)
);
CREATE INDEX IF NOT EXISTS sync_log_book_id_idx ON sync_log(book_id);
CREATE INDEX IF NOT EXISTS sync_log_user_no_idx ON sync_log(user_no);
```

### D5. `sync_dlq` schema (admin Postgres)

```sql
CREATE TABLE IF NOT EXISTS sync_dlq (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  book_id uuid NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  user_no text NOT NULL,
  error text NOT NULL,
  retry_count integer NOT NULL DEFAULT 0,
  last_retry_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS sync_dlq_book_user_idx ON sync_dlq(book_id, user_no);
```

注：保留 unique-ish 语义但用 `id` PK + (book_id, user_no) 索引（一个 pair 多次失败也只创一行 + retry_count 累加）。

### D6. Worker flow（`runSyncTick`）

```ts
async function runSyncTick(opts?: { bookId?: string }) {
  const db = getDb();
  const supabase = getSupabaseAdmin();

  // 1. Retry DLQ first (retry_count < 3, last_retry_at > 60s ago)
  // 2. Fetch admin books JOIN book_metadata; filter by opts.bookId if push trigger
  // 3. Fetch all user_registry from Supabase
  // 4. Compute (book × user) pairs by departments match
  // 5. LEFT JOIN sync_log to filter only un-synced pairs
  // 6. For each pair: transform book → Supabase row, upsert via supabase.from('books').upsert(..., { onConflict: 'user_id,book_hash' })
  // 7. On success: insert sync_log
  // 8. On failure: upsert sync_dlq (book_id, user_no) increment retry_count
  // 9. Return metrics { fannedOut, succeeded, failed, dlqEntries }
}
```

### D7. Cron endpoint

`apps/readest-admin/src/app/api/admin/sync-tick/route.ts`:

```ts
export const runtime = 'nodejs';

export async function POST(req: NextRequest) {
  const auth = req.headers.get('authorization') ?? '';
  const expected = `Bearer ${process.env.CRON_SECRET ?? ''}`;
  if (!process.env.CRON_SECRET || auth !== expected) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const metrics = await runSyncTick();
  return NextResponse.json({ ok: true, metrics });
}
```

### D8. DLQ 重试策略

- retry_count < 3 + last_retry_at NULL or > 60s ago → 重试
- retry_count == 3 → 跳过（人工处理）
- 成功后 DLQ 删除该行

### D9. 不限并发 / 不分页

Demo + early prod scale，每次 cron tick 一次性 fan-out 所有未同步 pairs。后续大规模上线再加分页 + worker pool。

## Requirements

1. 新 admin migration `0003_sync_log_and_dlq.sql` 创建 sync_log + sync_dlq
2. 新 admin drizzle schema 加 `syncLog`、`syncDlq`
3. 新 admin lib `apps/readest-admin/src/libs/supabaseAdmin.ts`（镜像 readest-app pattern）
4. 新 admin lib `apps/readest-admin/src/libs/syncWorker.ts`：核心 `runSyncTick(opts?)` + helper `expandDepartments(book, users)` + `transformBookForFanout(book)` 等
5. 新 admin cron endpoint `apps/readest-admin/src/app/api/admin/sync-tick/route.ts`
6. admin `.env.example` 加 `SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY` + `CRON_SECRET`
7. 单测：
   - `runSyncTick` 核心 path（mock drizzle + supabase）：empty / new pair / already-synced skip / DLQ retry / failure recorded
   - `expandDepartments` matrix（'\*' / 部门交集 / null）
   - cron endpoint 401 / 200
8. 主 session 浏览器 / curl 实测 cron endpoint 401 path

## Acceptance Criteria

- [ ] **AC-1** `0003_sync_log_and_dlq.sql` migration 文件存在 + README 更新（admin migrations 目录已有约定）
- [ ] **AC-2** `supabaseAdmin.ts` (admin) 单例 + `SUPABASE_SERVICE_ROLE_KEY` env 缺失时清晰报错
- [ ] **AC-3** `syncWorker.runSyncTick()` 实现完整 fan-out 流程（fetch / expand / upsert supabase / write sync_log / on fail write dlq）
- [ ] **AC-4** Cron endpoint `POST /api/admin/sync-tick` Bearer auth + 调 runSyncTick + 返回 metrics
- [ ] **AC-5** Unit tests cover: empty input / new pair fan-out / already-synced skip / failure → DLQ / DLQ retry / 401 / 200
- [ ] **AC-6** lint / typecheck / 测试全过
- [ ] **AC-7** 主 session curl POST sync-tick 无 secret → 401（验证 endpoint 挂载）

## Definition of Done

- AC 全过
- 主 session curl 401 path 实测
- 在 commit message 内告诉 user：
  - 跑 admin migration `0003_sync_log_and_dlq.sql`
  - 配 admin `.env`：`SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `CRON_SECRET`
  - 后续手动 curl 触发：`curl -X POST localhost:3001/api/admin/sync-tick -H "Authorization: Bearer $CRON_SECRET"`

## Out of Scope

- Cron 真实部署调度（Vercel/Cloudflare cron config — 后续 P5）
- Admin API fire-and-forget push trigger（P3 独立 task）
- Delete / update propagation（P4 独立 task）
- Monitoring / alerting（P5 独立 task）
- Pagination / worker pool（早期 demo scale 不需要）
- iSungrow 通讯录接入（独立 task）

## Technical Approach

### `apps/readest-admin/src/libs/supabaseAdmin.ts`

```ts
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

let cached: SupabaseClient | null = null;

/**
 * Returns the cached Supabase admin client (SERVICE_ROLE_KEY).
 * Mirror of apps/readest-app/src/utils/supabaseAdmin.ts.
 * ⚠️ DANGER: Server-only. Never expose to browser bundles.
 */
export function getSupabaseAdmin(): SupabaseClient {
  if (cached) return cached;
  const url = process.env['SUPABASE_URL'];
  const key = process.env['SUPABASE_SERVICE_ROLE_KEY'];
  if (!url) throw new Error('Missing required env: SUPABASE_URL');
  if (!key) throw new Error('Missing required env: SUPABASE_SERVICE_ROLE_KEY');
  cached = createClient(url, key, { auth: { persistSession: false } });
  return cached;
}
```

### `apps/readest-admin/src/db/schema.ts` 增量

```ts
export const syncLog = pgTable(
  'sync_log',
  {
    bookId: uuid('book_id')
      .notNull()
      .references(() => books.id, { onDelete: 'cascade' }),
    userNo: text('user_no').notNull(),
    syncedAt: timestamp('synced_at', { withTimezone: true }).defaultNow().notNull(),
    status: text('status').notNull().default('ok'),
  },
  (t) => ({ pk: primaryKey({ columns: [t.bookId, t.userNo] }) }),
);

export const syncDlq = pgTable('sync_dlq', {
  id: uuid('id').primaryKey().defaultRandom(),
  bookId: uuid('book_id')
    .notNull()
    .references(() => books.id, { onDelete: 'cascade' }),
  userNo: text('user_no').notNull(),
  error: text('error').notNull(),
  retryCount: integer('retry_count').notNull().default(0),
  lastRetryAt: timestamp('last_retry_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});
```

### `apps/readest-admin/src/libs/syncWorker.ts` 设计

模块导出：

- `runSyncTick(opts?: { bookId?: string }): Promise<TickMetrics>`
- `expandDepartments(book: BookWithMetadata, users: UserRegistryRow[]): string[]` — pure helper
- `transformAdminBookForSupabase(book: BookWithMetadata, userNo: string): SupabaseBookRow` — pure helper
- 类型 `TickMetrics = { fannedOut, succeeded, failed, dlqEntries, dlqRetries }`

测试覆盖（mock supabase + drizzle）：

- empty admin books → 0 fanned out
- 1 book × 1 user new pair → upsert called + sync_log inserted
- 1 book × 1 user already in sync_log → skip
- supabase upsert throws → sync_dlq inserted
- DLQ retry path：sync_dlq with retry_count=1 → retry → success removes dlq

### Cron endpoint

如上 D7 段。

### 主 session 浏览器 / curl 实测

```bash
# 401 (no secret):
curl -X POST http://localhost:3001/api/admin/sync-tick -w "\n%{http_code}\n"
# expected: 401 Unauthorized

# 200 (with secret) — requires:
# (1) user runs migration 0003_sync_log_and_dlq.sql against admin DB
# (2) user sets admin .env CRON_SECRET=test123 + SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY
# (3) user runs apps/readest-app/supabase/migrations/0001_user_registry.sql first (P1 dependency)
```

主 session 只实测 401 path（无 secret 即可，不需要 DB / Supabase 配置）。200 path 由 unit test cover。

## Decision (ADR-lite)

**Context**: P2 worker 是方案 B 的 fan-out 核心，运行在 admin app 内（避免新独立服务），需要写 Supabase 同时读 admin Postgres。

**Decision**:

- Admin app 新加 `SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY` env + `supabaseAdmin.ts` lib（跨 admin/user-app 第二处 supabase client）
- sync_log + sync_dlq 表放 admin Postgres（worker 主家）
- Cron endpoint Bearer `CRON_SECRET` 防 unauth 调用
- DLQ retry: 3 次上限 + 60s 冷却
- 每次 tick 全扫不分页（demo scale）

**Consequences**:

- ✅ Worker 跟 admin DB 在同一进程，事务一致性强
- ✅ user-app 完全不动
- ⚠️ admin app 多一处 supabase client，未来 supabase URL/key 变更要改两处
- ⚠️ 不分页：>10k pairs 时 cron tick 慢，需要 P5 分页改造
- ⚠️ Department resolver 是 in-memory filter，registry > 1000 user 时需要 server-side filter

## Technical Notes

- 类似 admin lib 已有：`libs/books.ts` (db.transaction)、`libs/audit.ts` (auditLog write)
- Admin migrations 文件命名：`NNNN_<description>.sql`（已有 0000-0002）
- drizzle `primaryKey` import: `import { primaryKey } from 'drizzle-orm/pg-core'`
- Supabase upsert returns row count via `data` / error via `error` field
- 单测 mock 模式：`vi.mock('@/libs/supabaseAdmin', ...)` + `vi.mock('@/db/client', ...)`
