# P1: user_registry table + self-report endpoint

## Goal

实现 sync worker 方案 B 的 Phase 1 基础设施：让 readest-app 用户登录后能自报身份到一张 registry 表，给后续 worker（P2）做 user-book fan-out 时知道"哪些 user 真的活跃 + 哪些 department 该收 book"。

## Discovered constraints（auto-context）

### Identity model

- `Identity` 类型只含 `userCode / userNo / locale / id`（`apps/readest-app/src/types/auth.ts`），**没有 `departments` 字段**
- SungrowSSO token claims 也只有 `{ userCode, userNo, locale }`（`apps/readest-app/src/utils/access.ts:72-77`）
- → registry 无法从 token 直接拿 departments；必须靠**外部 lookup**（mock-users.ts dev / 未来 iSungrow 通讯录 prod）

### DB 隔离 → Registry 放哪？

- proposal 原文写 "admin Postgres user_registry"，但 user-app 没有 admin Postgres 连接
- **关键 pivot**：readest-app 已经用 `getSupabaseAdmin()` + `SUPABASE_SERVICE_ROLE_KEY` 直写 Supabase（`pages/api/sync.ts:11`），跨 admin DB 写入需新建连接 + CORS handshake
- → **决定**：**user_registry 放 Supabase**，复用现成基础设施。P2 worker 跨 DB 读时既读 admin Postgres (books) 也读 Supabase (user_registry)（worker 在 admin app 内，已有 SUPABASE_SERVICE_ROLE_KEY）

### Mock departments 数据源

- `apps/readest-admin/src/libs/mock-users.ts` 有 dev 用 userNo → departments 映射
- P1 endpoint 收到 token 后 lookup mock-users.ts 拿 departments 写入；找不到则 departments=null
- → 数据源是 `apps/readest-admin`，但 endpoint 在 `apps/readest-app` —— **该 mock 文件不能直接 import**（跨 app boundary）

  解决：
  - 选项 1: 把 mock-users.ts 复制到 readest-app（duplicate code）
  - 选项 2: 抽到 `packages/` shared（按本仓 workspace 结构走）
  - **选项 3（推荐）**: 让 mock 数据作为 **endpoint 内的 inline constant**（P1 是 demo seed，prod 由 iSungrow API 替代），代码注释清晰标注 "DEMO ONLY"

## Requirements

### 1. Supabase migration (SQL)

新建表（**P1 deliverable 内含 SQL 文件**，user 需手动在 Supabase 控制台跑或 supabase CLI）：

```sql
CREATE TABLE IF NOT EXISTS user_registry (
  user_no       text PRIMARY KEY,
  user_code     text NOT NULL,
  departments   text[],            -- NULL 表示 '*' 等同 / 后续 backfill
  locale        text,
  first_seen_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS user_registry_departments_gin ON user_registry USING GIN (departments);
```

SQL 文件放 `apps/readest-app/supabase/migrations/0001_user_registry.sql`（如果 `supabase/` 目录不存在，新建 + README 说明 P1 阶段手动跑）。

### 2. POST /api/user/registry endpoint

`apps/readest-app/src/pages/api/user/registry.ts`：

```ts
// Pseudo-code:
// 1. Verify bearer token via verifySsoAccessToken (existing helper)
// 2. Extract { userCode, userNo, locale } from identity
// 3. Lookup departments via inline mock seed (DEMO ONLY)
// 4. supabaseAdmin.from('user_registry').upsert({
//      user_no: userNo,
//      user_code: userCode,
//      departments,
//      locale,
//      last_seen_at: new Date().toISOString(),
//    }, { onConflict: 'user_no' })
// 5. Return { ok: true, userNo, departments }
```

- Auth：bearer token verify（复用 sync.ts 的 pattern）
- 401 if token invalid
- 500 if Supabase fail（带 error code）
- **Idempotent**：upsert 模式

### 3. Client-side auto-trigger

`readest-app` 登录成功后自动调一次 registry endpoint。最低风险时机：

- **首选**：在现有 `useBooksSync.pullLibrary` 第一次跑前调一次（已有 user/token 保证）
- 备选：登录回调后 useEffect 调一次
- 错误处理：失败 console.warn 不阻塞主流程（fail-open）

### 4. Tests

- 单测：
  - endpoint 401 if no/invalid bearer
  - endpoint 200 + supabaseAdmin.upsert called with correct args（mock supabase client）
  - mock departments lookup hit / miss 都验证
- 集成测试：trigger 后 supabase 控制台能查到行（**主 session 浏览器实测 trigger，但 Supabase 行验证由 user 在控制台看，因为主 session 无 Supabase 控制台 access**）

## Acceptance Criteria

- [ ] **AC-1** Supabase SQL migration 文件存在 `apps/readest-app/supabase/migrations/0001_user_registry.sql`
- [ ] **AC-2** POST /api/user/registry endpoint 实现 + 单测覆盖 401/200/upsert args
- [ ] **AC-3** 客户端 auto-trigger 在 useBooksSync.pullLibrary 前调一次
- [ ] **AC-4** 主 session 浏览器实测：触发 endpoint 后 server log 打印 `[registry] upsert success userNo=...` 或类似
- [ ] **AC-5** lint / typecheck / 测试全过

## Definition of Done

- AC 全过
- **主 session 浏览器实测端点真的被调用**（看 server log）
- 在 PRD/commit message 里明确告诉 user：他需要去 Supabase 控制台跑一次 migration SQL + 验证 user_registry 表创建 + 登录后看到行

## Out of Scope

- iSungrow 通讯录 API 接入（departments 真数据源 —— 后续独立 task）
- P2 worker（fan-out 逻辑 —— 独立 task）
- 删 / 改 department 时清理 registry（registry 是 append-only 模式，departments 始终用最新 upsert 值）
- Supabase RLS policy on user_registry（用 SERVICE_ROLE_KEY 直写，绕 RLS）

## Technical Approach

### 文件改动清单

- 新增 `apps/readest-app/supabase/migrations/0001_user_registry.sql`（SQL）
- 新增 `apps/readest-app/supabase/migrations/README.md`（手动跑指南）
- 新增 `apps/readest-app/src/pages/api/user/registry.ts`（endpoint）
- 新增 `apps/readest-app/src/__tests__/api/user/registry.test.ts`（单测）
- 修改 `apps/readest-app/src/app/library/hooks/useBooksSync.ts`（auto-trigger）

### inline mock seed（DEMO ONLY，放 endpoint 文件内）

```ts
// DEMO ONLY — replaced by iSungrow contacts API in production.
// Source: apps/readest-admin/src/libs/mock-users.ts (kept in sync manually).
const MOCK_DEPT_LOOKUP: Record<string, string[]> = {
  '10041885': ['*'],
  // ... 其他 mock-users.ts 内的 userNo → departments 映射
};
```

实现时 sub-agent 读 mock-users.ts 完整拷过来。

## Decision (ADR-lite)

**Context**: P1 是 sync worker 方案 B 的入口，必须解决"哪些 user 活跃 + 部门归属"问题。但 SungrowSSO token 没给 departments，跨 DB 写入 admin Postgres 复杂。

**Decision**:

- Registry 放 Supabase（不放 admin Postgres，违 proposal 原文但更务实）
- departments 用 inline mock lookup（DEMO ONLY，prod 替换为 iSungrow API）
- Auto-trigger 在 pullLibrary 前

**Consequences**:

- ✅ 复用现成 getSupabaseAdmin() 模式，零新跨 DB 复杂度
- ✅ P2 worker 同样用 SERVICE_ROLE_KEY 读 Supabase user_registry + admin Postgres books → 写 Supabase books
- ⚠️ 跟 proposal 原文偏差（admin Postgres → Supabase），P2 PRD 需对齐
- ⚠️ mock departments 是 demo-grade，prod 部署前必须接 iSungrow 通讯录 API（新 task）

## Technical Notes

- `apps/readest-app/src/utils/access.ts` `verifySsoAccessToken` 复用 token verify
- `apps/readest-app/src/utils/supabaseAdmin.ts` `getSupabaseAdmin()` 复用 admin client
- `apps/readest-app/src/pages/api/sync.ts` 参考其 `ctx.userNo` 解出 + token verify pattern
- 主 session 浏览器实测义务：trigger endpoint + 看 server log；Supabase 行验证由 user 在控制台
