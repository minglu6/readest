# 调查：admin 上传书后 user 端 sync 拉不到

## Goal

定位 admin 端上传的书为什么用户端 readest-app sync 拉不到。任务定位为**纯调查**，不修代码 —— 真因发现后需要架构 initiative 修复，超出本任务范围。

## Root Cause（已确定）

**Admin 端和 user 端用的是两套完全分离的 DB，没有任何数据桥**。

### Admin 端 (`apps/readest-admin/`)

- **DB**：Drizzle ORM + 本地 Postgres
- **`books` 表结构** (`src/db/schema.ts:7-17`)：`id / hash / format / title / author / fileKey / fileSize / coverKey / uploadedAt`
  - **无 `userCode` / `user_id` / `owner` 列** —— books 是全局表
- **可见性控制**：`book_metadata.departments` (text[]) + `secrecyLevel`
- **上传写入**（`src/libs/books.ts:37-70` `createBookIfNew`）：只 INSERT `books` + `book_metadata`
- **完全无 user-book 关联表**
- **上传表单**（`src/components/BookFormDrawer.tsx:39-89`）：file / title / author / category / departments / secrecy_level / description —— **没有"关联用户"字段**

### User 端 (`apps/readest-app/`)

- **DB**：Supabase（完全独立的 Postgres 实例）
- **Sync API**（`src/pages/api/sync.ts:81`）：`.from('books').select('*').eq('user_id', ctx.userNo)`
- **`books` 表（Supabase）**：有 `user_id` 列（UUID，FK → auth.users）；按 `user_id` 直接过滤
- **`user_id = ctx.userNo`**：从 SungrowSSO bearer token 解出来的 userNo

### Bug 解释

1. Admin 上传 → 写 admin 的 Postgres `books` 表（无 user 关联）
2. User 登录 → bearer token → `userNo` → `GET /api/sync?type=books`
3. Sync handler 查 **Supabase** `books` where `user_id = userNo`
4. **Supabase 里没有任何 admin 上传的行** → 返回 0 books
5. `updateLibrary` early-return → `setLibrary([])` 不被调 → `lastSyncedAtBooks=0` 永远不更新
6. 用户看到的"2 本"是 `library/page.tsx` 的 `demoBooks` 机制注入（首次空 library 时加 demo）

## What I already know

- **DB 用对了**：admin Drizzle + 本地 Postgres，user-app Supabase（之前架构选型决定）
- **bridge 完全缺失**：没有任何代码 / cron / view / trigger 把 admin Postgres 的 books 同步到 Supabase
- **3 个独立 Explore 交叉验证**：
  - `apps/readest-admin/src/components/BookFormDrawer.tsx` 表单无 user 字段
  - `apps/readest-admin/src/app/api/admin/books/route.ts` POST handler 只写 admin DB
  - `apps/readest-app/src/pages/api/sync.ts` sync handler 只查 Supabase

## Architecture Options（不在本任务实施，留给 user 决策）

### A. 跨 DB Fan-out（admin 写时同步推到 Supabase）

- admin POST `/api/admin/books` 完成 admin DB 写入后，按 `book_metadata.departments` 展开成目标 userCode 列表，对每个 user 写一行到 Supabase `books`
- 需：Supabase service role key 配到 admin / 跨 DB 事务一致性 / 失败重试
- 复杂度：中等。新 user 加入部门时还要补历史书

### B. 后台 worker / cron 反向同步

- 独立 worker 周期性扫 admin Postgres `books` 表 → 按 department 展开 → upsert Supabase `books`
- 需：新服务部署 / cron 调度 / state tracking
- 复杂度：中。数据延迟可控（10s-1min）

### C. User 端 sync API 改为直连 admin DB

- `apps/readest-app/src/pages/api/sync.ts` 改用 admin Postgres + 按 user.departments 过滤 `book_metadata.departments`
- 需：sync API 接入 admin DB 连接 / 重写 query / 兼容已有 Supabase 数据（notes/configs）
- 复杂度：中等偏大。读写分离两套 DB

### D. 共享单一 DB（最彻底，但最大改动）

- 把 readest-app 后端从 Supabase 迁到跟 admin 一样的 Postgres
- 需：数据迁移 / sync API 重写 / auth flow 重接 / 移除 supabase 依赖
- 复杂度：大。1-2 个 sprint 工作量

### E. 给 books 加 user_id + admin 端在上传时展开

- 在 admin Postgres `books` 表加 `user_id` 列（数组或独立 user_books 表）
- admin 端要 fan-out（一本书 N 个 user 行）
- 同时 sync API 改用 admin DB（同 C）
- 复杂度：中等偏大

## Recommendations

**短期**：方案 B（后台 worker）—— 不破坏现有架构，新加服务隔离风险，可逐步上线。

**长期**：方案 D（单 DB）—— 消除 dual-DB 架构本身的问题，但工作量大，应作为 quarterly initiative。

**短期 demo workaround**：在 admin 上传后**人工**给 Supabase `books` 表 INSERT 一行 `(user_id, book_hash, format, title, ...)` 让 user 端能看到。或者直接给 user 端的 `library.json` 手动写 books（绕过 sync）。

## Acceptance Criteria

本任务无代码修复，AC = 调查结论清晰：

- [x] 定位 admin 上传的目标 DB（admin Postgres）
- [x] 定位 user-app sync 的目标 DB（Supabase）
- [x] 确认两者无桥（无 fan-out / cron / view）
- [x] 列举 5 个可选 architecture direction
- [x] 给 user 短期 + 长期建议

## Out of Scope

- 实际实现任何 architecture option（每个都是独立大 task / initiative）
- 数据库 schema 迁移
- 后端服务部署

## Technical Notes

- Admin DB 上传 INSERT: `apps/readest-admin/src/libs/books.ts:41-69`
- Admin form 字段: `apps/readest-admin/src/components/BookFormDrawer.tsx:39-89`
- Admin POST handler: `apps/readest-admin/src/app/api/admin/books/route.ts:57-165`
- User sync handler: `apps/readest-app/src/pages/api/sync.ts:30-177` (esp. line 81)
- User auth: `apps/readest-app/src/utils/access.ts:144-162`
- 之前任务的诊断印证: `lastSyncedAtBooks=0` + demoBooks fallback 都是 sync 返回 0 books 的下游表现
