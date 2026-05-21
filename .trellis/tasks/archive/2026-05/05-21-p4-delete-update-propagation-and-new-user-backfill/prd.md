# P4: Delete/update propagation + new-user backfill

## Goal

Phase 4 of admin→Supabase books sync (plan B). MVP P1-P3 已 ship fan-out 主路径 + push trigger；P4 补三个空缺：(a) admin DELETE book 时 Supabase 对应行也删，(b) admin PUT departments 变化时按 diff 增删 user 行，(c) 新 user 第一次登录后 backfill 历史所有他能看到的书。

## Discovered constraints (auto-context)

### Admin DELETE handler

- `apps/readest-admin/src/app/api/admin/books/[id]/route.ts:216` `export async function DELETE(...)` → 调 `deleteBook(db, id)` (libs/books.ts:185)
- admin `books` 表 ON DELETE CASCADE → `book_metadata`、`sync_log`、`sync_dlq`（P2 加的）自动清
- `audit_log.book_id` ON DELETE SET NULL（保留审计）
- **Supabase `books` 表对应行不会自动清** —— 必须显式 sync 删
- **Critical**：delete 后 admin books 表已无此行，没法事后查 hash；handler 必须在 `deleteBook` 之前先 capture `bookHash`

### Admin PUT handler

- `apps/readest-admin/src/app/api/admin/books/[id]/route.ts:103` `export async function PUT(...)` 已 patch `departments`（line 144-147）
- **Critical**：必须在 `updateBookMetadata` 之前 capture `oldDepartments`，update 完 trigger 用 `(oldDepts, newDepts)`

### P1 registry endpoint

- `apps/readest-app/src/pages/api/user/registry.ts` upsert user_registry 后直接返回；目前不 trigger 任何 backfill
- registry endpoint 在 readest-app，admin worker 在 readest-admin —— 跨 app HTTP 调用？或者 registry endpoint 自己启动 sync？
- **决定**：registry endpoint 完成 upsert 后 fire-and-forget POST 一个 admin endpoint（`/api/admin/sync-user-backfill`）带 CRON_SECRET。admin endpoint 调 `runUserBackfillSync(userNo)`。

### P2/P3 已有模式

- `apps/readest-admin/src/libs/syncWorker.ts`：`runSyncTick()` + helpers + `expandDepartments`
- `apps/readest-admin/src/libs/syncTrigger.ts`：`triggerSyncTickAsync(bookId)` fire-and-forget pattern
- 复用：worker 用 named export 形式拆 4 个职责 + syncTrigger 加 3 个对应 fire-and-forget helpers

## Design Decisions (按推荐已定)

### D1. DELETE 传播

新 worker function `runBookDeletionSync(bookHash: string)`:

1. supabase.from('books').delete().eq('book_hash', bookHash) — 跨所有 user_id
2. （admin sync_log / sync_dlq 已被 CASCADE 清掉，无需操作）

新 syncTrigger helper `triggerSyncDeleteAsync(bookHash)` fire-and-forget。

DELETE handler 改造：在 `deleteBook(db, id)` 之前 SELECT hash → deleteBook → trigger。

### D2. PUT departments 传播

新 worker function `runDepartmentsChangeSync(bookId: string, oldDepts: string[] | null, newDepts: string[] | null)`:

1. fetch admin book by id（hash + metadata）
2. fetch supabase user_registry
3. oldUsers = expandDepartments(oldDepts, registry)
4. newUsers = expandDepartments(newDepts, registry)
5. addedUsers = newUsers - oldUsers
6. removedUsers = oldUsers - newUsers
7. for each addedUser: upsert supabase books + insert sync_log (复用 fan-out 路径)
8. for each removedUser:
   - supabase.from('books').delete().eq('user_id', userNo).eq('book_hash', hash)
   - admin db delete from sync_log where book_id=X AND user_no=Y
   - admin db delete from sync_dlq where book_id=X AND user_no=Y

新 syncTrigger helper `triggerDepartmentsChangeAsync(bookId, oldDepts, newDepts)` fire-and-forget。

PUT handler 改造：在 `updateBookMetadata(db, id, patch)` 之前 SELECT current book_metadata.departments → update → if departments key in patch → trigger 用 (oldDepts, newDepts)。

### D3. 新 user backfill

新 worker function `runUserBackfillSync(userNo: string)`:

1. supabase fetch user_registry row by user_no（拿 departments）
2. admin db fetch all books JOIN book_metadata
3. for each book: 如果 expandDepartments([book], [thisUser]) 包含 userNo（即 user 能看到这本）:
   - 检查 sync_log 已有 (book.id, userNo) → skip
   - 否则 fan-out (transformAdminBookForSupabase + supabase upsert + insert sync_log；fail → sync_dlq)
4. return metrics { backfilled, succeeded, failed }

新 admin endpoint `POST /api/admin/sync-user-backfill`:

- Bearer CRON_SECRET (同 sync-tick)
- body: `{ userNo: string }`
- 调 runUserBackfillSync(userNo) → return metrics

新 syncTrigger helper `triggerUserBackfillAsync(userNo)` (在 readest-app 内) —— fire-and-forget POST to admin endpoint。

readest-app `pages/api/user/registry.ts` 改造：upsert user_registry 完成后调 triggerUserBackfillAsync(userNo)。

### D4. 跨 app HTTP 调用 readest-app → admin

- readest-app 需要 admin endpoint URL + CRON_SECRET
- 新 env：`ADMIN_API_BASE_URL`（e.g. http://localhost:3001）+ `CRON_SECRET` （readest-app 端的 env，跟 admin 端的相同值）
- 共享 secret，靠运维同时配两边

### D5. Idempotency 验证

- DELETE: `.delete().eq('book_hash', hash)` 重复执行幂等
- Departments change: addedUsers 用 upsert 幂等；removedUsers DELETE 用 .eq() 幂等
- Backfill: 复用 sync_log 跳过已同步，幂等

### D6. 失败处理

- `runBookDeletionSync`: 失败仅 log + 返回 error（不进 DLQ，因为 admin book 已 hard-delete，重试不可能找到原始数据；下次手动 SQL 清理）
- `runDepartmentsChangeSync` 的 removedUser delete 失败: log + 继续（残留 Supabase 行不影响 user 体验，只是 user 仍能看到一本不该看的书；下次 PUT 触发再清）
- `runUserBackfillSync` 失败: 走 P2 sync_dlq 通道（user 后续 cron tick 仍会重试）

## Requirements

1. `apps/readest-admin/src/libs/syncWorker.ts` 新增 export:
   - `runBookDeletionSync(bookHash: string): Promise<DeletionMetrics>`
   - `runDepartmentsChangeSync(bookId: string, oldDepts: string[] | null, newDepts: string[] | null): Promise<DepartmentsChangeMetrics>`
   - `runUserBackfillSync(userNo: string): Promise<BackfillMetrics>`
2. `apps/readest-admin/src/libs/syncTrigger.ts` 新增:
   - `triggerSyncDeleteAsync(bookHash: string): void`
   - `triggerDepartmentsChangeAsync(bookId: string, oldDepts: string[] | null, newDepts: string[] | null): void`
3. admin DELETE handler 改造：capture hash → delete → trigger
4. admin PUT handler 改造：capture oldDepartments → update → trigger 仅当 patch.departments 存在
5. 新 admin endpoint `POST /api/admin/sync-user-backfill` (Bearer CRON_SECRET, body { userNo })
6. readest-app `pages/api/user/registry.ts` 改造：upsert 完成后 fire-and-forget POST admin backfill endpoint
7. readest-app `apps/readest-app/.env.example` 加 `ADMIN_API_BASE_URL` + `CRON_SECRET`
8. 单测：3 个 worker function paths + 1 backfill endpoint + DELETE/PUT trigger wiring + registry endpoint trigger wiring

## Acceptance Criteria

- [ ] AC-1 `runBookDeletionSync` 删 supabase books（mock test 验证 supabase.delete called）
- [ ] AC-2 `runDepartmentsChangeSync` 正确 diff add/remove + 调用 add path 和 remove path
- [ ] AC-3 `runUserBackfillSync` 遍历所有 user 可见 books + 复用 sync_log 跳已同步
- [ ] AC-4 syncTrigger fire-and-forget helpers 不抛
- [ ] AC-5 DELETE handler 先 capture hash 后 trigger（失败 hash 必须保留）
- [ ] AC-6 PUT handler 仅 patch.departments 时 trigger
- [ ] AC-7 backfill endpoint 401/200/500 paths
- [ ] AC-8 registry endpoint backfill trigger 在 upsert 之后
- [ ] AC-9 unit tests 覆盖 +15 testcases (admin) + 2 (readest-app)
- [ ] AC-10 lint/typecheck/prettier 全过

## Definition of Done

- AC 全过
- 主 session curl POST `/api/admin/sync-user-backfill` 无 secret → 401 实测
- commit 内 user-facing instructions：readest-app `.env` 加 ADMIN_API_BASE_URL + CRON_SECRET

## Out of Scope

- Cron 部署调度（P5）
- Department change 时 admin 端 transaction（user 看不到几秒残留可接受）
- Backfill 性能优化（>1000 books 用户 backfill 慢，后续 P5 加分页）

## Technical Approach

### syncWorker.ts 新 exports

```ts
export type DeletionMetrics = { booksDeleted: number };
export type DepartmentsChangeMetrics = {
  added: number;
  removed: number;
  addedFailed: number;
  removedFailed: number;
};
export type BackfillMetrics = {
  eligible: number;
  backfilled: number;
  skipped: number;
  failed: number;
};

export async function runBookDeletionSync(bookHash: string): Promise<DeletionMetrics>;
export async function runDepartmentsChangeSync(
  bookId: string,
  oldDepts: string[] | null,
  newDepts: string[] | null,
): Promise<DepartmentsChangeMetrics>;
export async function runUserBackfillSync(userNo: string): Promise<BackfillMetrics>;
```

实现细节：复用 expandDepartments + transformAdminBookForSupabase + getSupabaseAdmin + getDb。每个新 function 独立 try/catch，console.log 输出 metrics。

### syncTrigger.ts 新 helpers

```ts
export function triggerSyncDeleteAsync(bookHash: string): void {
  void runBookDeletionSync(bookHash).catch((err) =>
    console.error('[syncTrigger] delete failed', bookHash, err),
  );
}
export function triggerDepartmentsChangeAsync(
  bookId: string,
  oldDepts: string[] | null,
  newDepts: string[] | null,
): void {
  void runDepartmentsChangeSync(bookId, oldDepts, newDepts).catch((err) =>
    console.error('[syncTrigger] departmentsChange failed', bookId, err),
  );
}
```

### DELETE handler 改

```ts
const existing = await findBookById(db, id);
if (!existing) return notFoundResponse();
const hash = existing.hash;
// ... existing delete logic ...
const removed = await deleteBook(db, id);
if (removed) {
  await writeAudit({...});
  triggerSyncDeleteAsync(hash);  // <-- new
}
```

### PUT handler 改

```ts
const existing = await findBookById(db, id);
const oldDepts = existing?.metadata?.departments ?? null;
// ... existing patch logic ...
const updated = await updateBookMetadata(db, id, patch);
// ... audit ...
if ('departments' in patch) {
  triggerDepartmentsChangeAsync(id, oldDepts, patch.departments ?? null); // <-- new
}
```

### Admin backfill endpoint

```ts
// apps/readest-admin/src/app/api/admin/sync-user-backfill/route.ts
export async function POST(req: NextRequest) {
  const auth = req.headers.get('authorization') ?? '';
  if (!process.env.CRON_SECRET || auth !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const body = (await req.json().catch(() => null)) as { userNo?: string } | null;
  if (!body?.userNo) return NextResponse.json({ error: 'Missing userNo' }, { status: 400 });
  try {
    const metrics = await runUserBackfillSync(body.userNo);
    return NextResponse.json({ ok: true, metrics });
  } catch (err) {
    return NextResponse.json({ ok: false, error: String(err) }, { status: 500 });
  }
}
```

### readest-app registry endpoint 改

```ts
// after supabaseAdmin.from('user_registry').upsert(...) success:
const adminBase = process.env['ADMIN_API_BASE_URL'];
const cronSecret = process.env['CRON_SECRET'];
if (adminBase && cronSecret) {
  void fetch(`${adminBase}/api/admin/sync-user-backfill`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cronSecret}` },
    body: JSON.stringify({ userNo }),
  }).catch((err) => console.warn('[registry] backfill trigger failed', err));
}
```

注：缺 env 时静默 skip（不阻塞 registry endpoint），保持 P1 fail-open 语义。

## Decision (ADR-lite)

**Context**: MVP P1-P3 已经让 admin upload→user library 正常工作；P4 补 delete/update/backfill 三块完整生命周期管理 + 新用户首次登录的初始化。

**Decision**:

- DELETE 走 hash-based supabase delete (capture hash before deleteBook)
- PUT departments diff 走 oldUsers/newUsers add/remove 双路径
- 新 user backfill 用跨 app HTTP（readest-app registry → admin backfill endpoint）+ CRON_SECRET 共享
- 失败容忍：DELETE 仅 log；PUT remove 失败可接受残留；backfill 走 DLQ 重试

**Consequences**:

- ✅ 完整生命周期闭环，无残留行
- ✅ 新 user 体验立刻有书（不等 cron 60s）
- ⚠️ readest-app 多一个 env (ADMIN_API_BASE_URL) + 跨 app HTTP 依赖（admin 挂会让 registry backfill silent fail，但 registry upsert 仍成功，cron 60s 会兜底）
- ⚠️ Department change 短期残留：admin 短时间内多次 PUT 不同 departments 可能产生 race（旧 trigger 还没跑完新 trigger 又来）—— 实际操作罕见，cron 兜底
- ⚠️ DELETE 失败时 admin DB 已 hard delete 但 Supabase 仍有行 —— user 仍看到一本不存在的书；下次该 user pullLibrary 时点开会触发 404，需要 user 端 graceful handling（已有现成 error toast）

## Technical Notes

- `findBookById` 已有 (libs/books.ts) 返回 BookWithMetadata，含 hash + departments
- DELETE handler line 216-260 + PUT handler line 103-200
- `deleteBook(db, bookId)` 返回 boolean
- worker test pattern：`vi.mock('@/libs/supabaseAdmin')` + `vi.mock('@/db/client')`
- registry endpoint test pattern：mock fetch + assert call args
