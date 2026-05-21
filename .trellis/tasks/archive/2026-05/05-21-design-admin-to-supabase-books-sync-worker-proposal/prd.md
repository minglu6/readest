# Architecture Proposal: Admin Postgres → Supabase Books Sync Worker

## Goal

设计方案 B（后台同步 worker）让 admin 上传的书出现在 user 端 library —— 不破坏现有两套 DB 的隔离，新增一层 sync 桥。本文档是 **architecture proposal**（设计文档），不是实现代码。完成后由 user 拍板决策，再拆 implementation 子任务。

## Discovered constraints（来自代码 auto-context）

### Identity model（极其重要的简化）

- **Supabase `books.user_id` 是 `text` 列存 `userNo` 字符串**，不是 UUID（`sync.ts:81 .eq('user_id', ctx.userNo)`、`sync.ts:135 user_id: ctx.userNo`）
- **没有标准 Supabase auth handshake**，readest-app 用 `SUPABASE_ANON_KEY` 直读直写，没有 RLS 强制要求 `auth.uid()`
- **`SUPABASE_SERVICE_ROLE_KEY` 已配** 在 admin app env（`supabaseAdmin.ts:26`）
- **结论**：worker 不需要 SSO ↔ Supabase UUID 映射；只需要拿 userNo list 直接写 Supabase books

### Books schema diff

- Admin Postgres `books`：`id (uuid) / hash / format / title / author / fileKey / fileSize / coverKey / uploadedAt`
- Supabase `books`：未在 git 中找到 migration（似乎是 Supabase 控制台手建）；预测 schema 包含 `user_id (text) / hash / format / title / author / ... / uploadedAt`（PK 推测 `(user_id, hash)`，跟 sync.ts:300 的 `onConflict: ['user_id', ...primaryKeys]` 一致）
- **Action item**：实现前需要先把 Supabase books 当前 schema dump 下来（用 `psql` 或 Supabase 控制台）确认列名 + PK

### Department → userNo list 数据源（**空白**）

- Admin DB 只有 `admin_users` 表（管理员 ~5 人），**无"所有员工"表**
- `mock-users.ts` 是 demo 时假数据，生产环境失效
- iSungrow SSO 通讯录 API **未集成**（P0-1 SSO 仅做了 admin 登录认证，没拉 user directory）
- **这是 worker 设计前必须先解决的依赖**

## Architecture Diagram

```
┌────────────────┐    SSO     ┌────────────────┐
│ readest-app    │ ─────────→ │ iSungrow SSO   │
│ (user login)   │            │   IdP          │
└────────┬───────┘            └────────────────┘
         │
         │ first login: POST /api/user/registry
         │   { userNo, userCode, departments[] }
         ▼
┌────────────────────────┐
│ admin Postgres         │
│   user_registry (NEW)  │
│   admin_users          │
│   books / metadata     │
└────────┬───────────────┘
         │
         │ trigger: (1) admin POST /books (push) — fire-and-forget
         │         (2) cron every 60s (pull) — gap filler
         ▼
┌────────────────────────┐    SERVICE_ROLE_KEY
│ sync worker            │ ───────────────────┐
│   booksFanOut()        │                    ▼
└────────────────────────┘          ┌────────────────────────┐
                                    │ Supabase Postgres      │
                                    │   books (user_id rows) │
                                    │   book_notes / configs │
                                    └────────────────────────┘
```

## Design Decisions

10 个独立决策，列出选项 + 推荐。底部 3 个 **BLOCKING** 决策需 user 拍板，其余按推荐默认。

### D1. Worker 部署形态

| Option                                          | 说明                                                        | Pros                                    | Cons                                                          |
| ----------------------------------------------- | ----------------------------------------------------------- | --------------------------------------- | ------------------------------------------------------------- |
| A. Next.js cron route in admin app              | Vercel/Cloudflare cron 调用 `/api/admin/sync-tick`          | 零新服务，复用 admin 部署               | cron 频率受平台限制（Vercel 最小 1min；Cloudflare cron 类似） |
| B. 独立 Node service                            | 新建 `services/sync-worker/`，pm2/systemd 部署              | 完全自主调度（1s 也行）                 | 多一个服务运维                                                |
| C. Postgres trigger + Supabase webhook          | admin DB INSERT trigger → webhook to Supabase Edge Function | 数据库层原子性最高                      | 工程量大；DB trigger 难调试                                   |
| **D. admin API fire-and-forget + cron 兜底** ⭐ | admin POST /books 完成后异步 fan-out；cron 60s 兜底漏       | 上传立即生效（用户体感最好）+ cron 防丢 | 两条路径要保持 idempotent                                     |

**推荐 D**：上传立即推送给用户（fire-and-forget 在 admin API 内），cron 60s 兜底补漏（防 worker 挂、admin API 异常吞掉的 case）。

### D2. user-book mapping 数据源（**BLOCKING**）

| Option                                      | 说明                                                                                              |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| A. iSungrow SSO 通讯录 API（按部门列 user） | 理想，需先调研 iSungrow 是否提供 + 接入                                                           |
| **B. User registry table** ⭐               | user 第一次登录 readest-app 时 POST 自报 userNo + departments；admin DB 新建 `user_registry` 表存 |
| C. 用 mock-users.ts                         | demo only，生产废                                                                                 |

**推荐 B**：自管 registry 避免依赖 iSungrow 通讯录（不一定有 / 权限审批长）；user 登录已经有 SSO token 含 departments 字段，直接 POST 一份到 admin DB 即可。Trade-off：新 user 第一次登录前 admin 不知道他存在，他第一次进 library 看到的还是 demoBooks（acceptable）。

### D3. 同步粒度

| Option                                | 说明                                                        |
| ------------------------------------- | ----------------------------------------------------------- |
| **A. 按 (book × user) 展开成多行** ⭐ | Supabase `books` 表里给每个 user 写一行（同一本书 N 行）    |
| B. 改 Supabase schema 用 join table   | 新增 `user_books (user_id, book_hash)` 关联表 + 改 sync API |

**推荐 A**：完全不动 user 端 sync 代码，零 user-app 改动。代价是 Supabase books 行数 = books × 平均部门人数（即使每行就几 kB 也没问题，假设 1000 本 × 100 人 = 10 万行，Postgres 无压力）。

### D4. 增量识别

| Option                                                       | 说明                                                                                                     |
| ------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------- |
| A. admin books 加 `last_fanned_out_at` 字段                  | 简单但侵入 admin schema                                                                                  |
| **B. 独立 `sync_log` 表** ⭐                                 | admin DB 新加 `sync_log (book_id, user_no, synced_at, status)`；worker 查 books JOIN sync_log 找未同步的 |
| C. 比较 admin books.uploaded_at vs Supabase books.created_at | 不需要新表，每次全量 diff                                                                                |

**推荐 B**：sync_log 既是增量索引也是 audit trail（哪个 user 什么时候第一次拿到这本书）；C 跨 DB 实时 diff 性能差。

### D5. 失败重试

| Option                                   | 说明                                                                                            |
| ---------------------------------------- | ----------------------------------------------------------------------------------------------- |
| **A. Idempotent upsert + 事务 + DLQ** ⭐ | Supabase INSERT ON CONFLICT DO UPDATE；失败行进 admin DB 的 `sync_dlq` 表；DLQ 行下次 cron 重试 |
| B. 简单重试 N 次                         | 失败丢日志                                                                                      |
| C. 消息队列 (Redis / SQS)                | 标准 backend 模式但工程量大                                                                     |

**推荐 A**：Postgres-native，零新基础设施。Idempotent 保证不重复插入。

### D6. 删除 / 更新语义

- Admin 删 book → worker 同步删 Supabase 对应所有 (user × book) 行（按 hash 删）。删除是 soft delete (`deletedAt`) 还是 hard delete？跟 admin 选择对齐（admin 现在是 hard delete from `books` cascade，所以 worker 也 hard delete）。
- Admin 改 `departments` → worker 需 diff old vs new dept list：新增 user 的 INSERT 新行，移除 user 的 DELETE 旧行（**该用户原本看得到现在看不到**，符合权限语义）。

### D7. 一致性 SLA

- 写入到可见的 P99 延迟目标：**<5s**（fire-and-forget 路径）+ **<60s**（cron 兜底路径）。
- 用户 first login 后到第一次能看到书：**<10s**（registry 写完 → cron tick → fan-out）。

### D8. 安全

- Worker 只在 server-side 执行（admin app server runtime），**绝不暴露 SUPABASE_SERVICE_ROLE_KEY 到浏览器**
- user_registry 写入端点 (`POST /api/user/registry`) 必须 bearer-token 验证 + 写入的 userNo 必须 == token 解出的 userNo（防伪造）
- DLQ 行 audit trail 必填 (`admin_user_no` who triggered)

### D9. 监控（observability）

- 每次 sync tick emit：fanOutCount / successCount / failCount / latencyMs（log 行或 metric）
- DLQ 行数告警阈值（如 >10 持续 5 min → alert）
- 短期：console.log + tail 日志
- 长期：Sentry 或 Grafana

### D10. 边界 case

- **新 user 第一次登录**：registry 写入后，worker 需要给该 user 补写历史所有他能看到的 books（按 departments 过滤）—— 这是另一条触发路径（"new user backfill"）
- **user 改了部门**：iSungrow 部门变更 → readest-app 下次登录写 registry 时更新 → worker 触发 diff 重算（add new books for new dept, optionally remove old books for old dept —— 是 hard remove 还是软处理？建议**保留旧书**，避免用户已读进度丢失感）
- **同部门并发 admin 上传**：每次都是独立 sync_log row，idempotent upsert 保证不冲突

## Implementation Plan

按 phase 拆分子任务，每个独立可上线：

### Phase 1 — Foundation: user registry

- 新增 admin DB migration `user_registry (user_no PK, user_code, departments[], last_seen_at, created_at)`
- 新增 readest-app `POST /api/user/registry` endpoint（user 端登录后自动调，幂等）
- 单测覆盖
- **预计 1-2 天**

### Phase 2 — Worker core: idempotent fan-out

- 新增 admin DB migration `sync_log (book_id, user_no, synced_at, status, error?) PK (book_id, user_no)`
- 新增 admin DB migration `sync_dlq (id, book_id, user_no, error, retry_count, created_at)`
- 新增 `apps/readest-admin/src/libs/syncWorker.ts`：核心函数 `runSyncTick()`
- 新增 `apps/readest-admin/src/app/api/admin/sync-tick/route.ts`：cron 触发入口
- 实现：
  1. 查 admin books JOIN sync_log 找未同步的 (book × user_registry by departments)
  2. Supabase upsert 每行
  3. 写 sync_log 成功标记
  4. 失败写 sync_dlq
- 单测 + 集成测试
- **预计 3-4 天**

### Phase 3 — Push trigger

- 修改 admin POST /books / PATCH /books/:id：完成后 fire-and-forget 调 `runSyncTick(bookId)`
- **预计 0.5-1 天**

### Phase 4 — Backfill + delete

- 新 user registry 写入时 trigger backfill
- admin DELETE book → worker 同步删 Supabase 对应行
- admin PATCH departments → worker diff
- **预计 1-2 天**

### Phase 5 — Cron deployment + monitoring

- Vercel/Cloudflare cron config（60s 间隔）
- 日志结构化
- DLQ 告警
- **预计 0.5-1 天**

**总工时**：6-10 天（不含 PR review / iteration）

## Decisions（已拍板）

- [x] **(Q1) Worker 部署形态** → **D：admin API fire-and-forget + cron 60s 兜底**。上传立即推送给用户（最佳体感），cron 兜底防漏。
- [x] **(Q2) user-book mapping 数据源** → **B：User registry table**。user 第一次登录 readest-app 时 POST `/api/user/registry` 自报 userNo + departments；admin DB 新建 `user_registry` 表。不依赖 iSungrow 通讯录（未集成）。
- [x] **(Q3) MVP scope** → **Phase 1-3 核心链路通（5 天工时）**。先让 admin upload → user library 真实跑通；P4（delete + backfill）和 P5（监控）独立后续 task。

## Acceptance Criteria（proposal 验收，不是 implementation 验收）

- [x] 数据流图清晰
- [x] 列出 10 个独立设计决策 + 推荐
- [x] Identity model 简化基于 auto-context 证据（user_id 是 text 不是 UUID）
- [x] 列出 Implementation plan + 工时预估
- [x] 标出 3 个 BLOCKING 决策让 user 拍板
- [x] 列出已知风险 + 边界 case

## Definition of Done（proposal 任务）

- PRD 完整覆盖所有设计决策
- 用户拍板 3 个 BLOCKING 决策
- 任务归档；按 user 决策结果拆分独立 implementation 子任务（每个 phase 一个 task）

## Out of Scope

- 实现任何 phase（每个 phase 独立子任务）
- Supabase books schema 改造（保持现状，靠展开多行兼容）
- 用户端 sync API 重写（不动 user-app）
- 跨 DB 实时 streaming（用 polling + push trigger 即可）
- 多区域部署 / DR

## Technical Notes

- 关键文件：
  - `apps/readest-app/src/pages/api/sync.ts`（user 端 sync, `.eq('user_id', ctx.userNo)`）
  - `apps/readest-app/src/utils/access.ts`（userNo 提取）
  - `apps/readest-app/src/utils/supabaseAdmin.ts`（SERVICE_ROLE_KEY 客户端）
  - `apps/readest-admin/src/db/schema.ts`（admin books / book_metadata / admin_users 表）
  - `apps/readest-admin/src/libs/books.ts:37-70`（admin upload 写入点）
  - `apps/readest-admin/src/libs/mock-users.ts`（mock 部门员工，需替换）
- 待获取：Supabase `books` 表完整 schema（用 `psql` 或 Supabase 控制台 dump 后写入本 PRD 的 Technical Notes）
