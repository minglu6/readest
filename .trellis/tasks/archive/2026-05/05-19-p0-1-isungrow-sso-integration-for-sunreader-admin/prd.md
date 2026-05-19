# P0-1 iSungrow SSO Integration for SunReader Admin

## Goal

把 `apps/readest-admin` 从 P1-3a 的 mock 鉴权（`X-Mock-User` header / cookie）升级到真实的 iSungrow OAuth2 SSO 登录，让企业管理员用工作账号进系统、用 `userNo` 作为审计主体。

## What I already know

### 来自上游决策（已落地）

- 5-13 已经在 `apps/readest-app` 完整接入了 iSungrow SSO：`libs/auth/SungrowSSOProvider.ts`（CSRF state + authorize redirect + callback handling + refresh + logout）+ `libs/auth/sungrow-bff.ts`（BFF token exchange + business-error-envelope handling，HTTP 200 + `{code:'error'}`）+ `app/auth/page.tsx`（极简登录页）+ `app/auth/callback/page.tsx`（code 校验 + 调 BFF + 写 localStorage）+ `/api/auth/sungrow/{exchange,refresh}` 两个 server route。
- 端到端验证：真 Sungrow access_token 调 sync/replicas、sync、storage/stats、storage/list 全部 200。`userNo`（如 `10041885`）作为主键 ADR-3 生效。
- AuthProvider 抽象坍缩为 Sungrow 单实现。

### admin 端凭证（2026-05-19 拿到，独立 client_id）

存在 `core://sso_test_env_credentials` 记忆里：

- `SUNGROW_SSO_CLIENT_ID=ai8fadeab9948f4cbeb447203f71011c14`
- `SUNGROW_SSO_CLIENT_SECRET=Bu5D8t`
- `SUNGROW_SSO_REDIRECT_URI=http://10.14.4.114:3001/auth/callback`
- `SUNGROW_SSO_BASE_URL=https://sso-sit.sungrow.cn`（跟 C 端共用）

### admin 端现状

- 整个 app 通过 `apps/readest-admin/src/libs/auth.ts` 的 `resolveUserFromRequest` 拿当前用户。
- 鉴权信息源：`X-Mock-User` header 或 `mock-user` cookie。
- mock 用户表硬编码 3 个：admin/alice/bob，分别带 dept / role / maxSecrecy。
- 顶部 `UserSwitcher` dropdown 通过 `POST /api/admin/mock-user` 写 cookie 切换身份。
- 业务上游：`/books` 列表 + 详情 + drawer 上传/编辑 + 删除 + audit 写入。

### 来自代码勘察（共通约束）

- BFF endpoints 已经有现成范式：`/api/auth/sungrow/exchange` + `/refresh`。admin 端 port 这两个 route 几乎零成本。
- `SungrowSSOProvider` 是 class，构造时不读 env，`beginLogin` 时才读 `NEXT_PUBLIC_SUNGROW_SSO_*` 拼 authorize URL。这意味着 admin 端可以直接复用同一个 class，只换 `.env.local` 配置。
- iSungrow `/uaa/parseJwt` 用 HTTP 200 + `{code:'error', message}` 业务错误码信封表达 token 过期，调用方必须显式识别——`sungrow-bff.ts` 已经做了这层 hack。

## Assumptions (待 brainstorm 收敛)

- 复用 readest-app 的 `SungrowSSOProvider` + BFF 代码（只换配置），不重写
- 用 cookie 存 SSO session（admin 端是 server-rendered，跟 C 端的 localStorage 模式可能要换）
- mock 鉴权要不要保留作为 dev fallback / 测试隔离（核心 Q1）
- 管理员权限怎么判定（核心 Q2）
- 部署到非 localhost 域名时 iSungrow callback 要再申请一套（核心 Q3）

## Open Questions

待 brainstorm：

- ~~Q1 mock 鉴权去留~~ → **保留作为 dev fallback**：`NODE_ENV !== 'production'` 时 `X-Mock-User` / `mock-user` cookie 仍可用；production 强制 SSO。UserSwitcher 也只在 dev 时显示。优势：现有 143 个测试不破坏，CI 无外部 IAM 依赖，dev 迭代快。
- ~~Q2 管理员权限判定~~ → **本地 admin_users 表**：加 `admin_users(userCode PK, role, departments[], maxSecrecy, created_at, created_by)`，migration seed 装入 `lightmanlu` 作为 super admin。P0-1 只提供 SQL 管理（无 UI）。原 mock 用户表替换。
- ~~Q3 audit 主键~~ → **Migration 重命名 user_code → user_no**：schema 字段对齐到 C 端 ADR-3。Drizzle migration + libs/audit.ts 同步改。老 mock 数据用虚拟 ID backfill（'admin' → 'mock-admin' 等）。
- ~~Q4 session 存储~~ → **与 C 端一致（localStorage 主存）+ cookie 镜像**：复用 readest-app 的 `SungrowSSOProvider` localStorage 写法（client 端 silent refresh 等保持 C 端体验），**同时** callback 成功时把 access_token + refresh_token 写一份 cookie（path=/，SameSite=lax；access_token 非 httpOnly 以便 client fetch 加 Authorization 复用同一份；refresh_token httpOnly 限 server），让 admin 的 server components 通过 next/headers 直接读 token 解析 userNo。Logout 时双清。代价：双写一致性（在 provider 侧统一处理）。
- ~~Q5 UserSwitcher 去留~~ → **dev 仅显示 + 生产不渲染**。`NODE_ENV !== 'production'` 时渲染原 P1-3a 下拉；生产只渲染 SSO 账号名 + 退出按钮（调 BFF logout endpoint 清双 cookie + localStorage 后跳 /auth）。Impersonation 工具留作 P1+ 单独排期。

## Decisions (ADR-lite — 全部已收敛)

| Q                    | 决策                                                                                                                                                          |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Q1 mock 鉴权         | **dev fallback**（NODE_ENV !== 'production' 启用，UserSwitcher 同条件渲染）                                                                                   |
| Q2 admin 权限判定    | **本地 admin_users 表**（migration seed lightmanlu 为 super admin，无管理 UI 阶段）                                                                           |
| Q3 audit 主键        | **Migration 重命名 user_code → user_no**，对齐 C 端 ADR-3                                                                                                     |
| Q4 session 存储      | **localStorage 主存 + cookie 镜像**（access_token cookie 非 httpOnly，refresh_token cookie httpOnly），server components 走 cookie，client 复用 C 端 provider |
| Q5 UserSwitcher 去留 | **dev 仅显示 + 生产不渲染**，生产顶部只有 SSO 账号名 + 退出                                                                                                   |

## Requirements (MVP — P0-1 单 PR)

### Stage B（先做，无代码改动 / 仅配置）

- 把 admin SSO 凭证写入 `apps/readest-admin/.env.local`（参考 readest-app/.env.local 格式）：
  ```
  NEXT_PUBLIC_SUNGROW_SSO_BASE_URL=https://sso-sit.sungrow.cn
  NEXT_PUBLIC_SUNGROW_SSO_CLIENT_ID=ai8fadeab9948f4cbeb447203f71011c14
  NEXT_PUBLIC_SUNGROW_SSO_REDIRECT_URI=http://10.14.4.114:3001/auth/callback
  SUNGROW_SSO_BASE_URL=https://sso-sit.sungrow.cn
  SUNGROW_SSO_CLIENT_ID=ai8fadeab9948f4cbeb447203f71011c14
  SUNGROW_SSO_CLIENT_SECRET=Bu5D8t
  SUNGROW_SSO_REDIRECT_URI=http://10.14.4.114:3001/auth/callback
  ```
- 用 curl 打 `https://sso-sit.sungrow.cn/uaa/oauth/token`（grant_type=client_credentials 或 authorization_code 的预检）测凭证有效性。如果凭证无效，找 IAM 修，**不进 Stage A**。

### Stage A（主代码）

**1. Port SSO 代码到 admin**

- `apps/readest-admin/src/libs/auth/SungrowSSOProvider.ts` ← 复制 readest-app 同名文件
- `apps/readest-admin/src/libs/auth/sungrow-bff.ts` ← 同上
- `apps/readest-admin/src/app/auth/page.tsx` ← 极简登录页（"用 iSungrow 登录"按钮）
- `apps/readest-admin/src/app/auth/callback/page.tsx` ← code 校验 + 调 BFF + **双写 localStorage + cookies** + 跳 /books
- `apps/readest-admin/src/app/api/auth/sungrow/exchange/route.ts` + `refresh/route.ts` ← 复用 BFF logic，token endpoint 一致
- 新增 `logout/route.ts` ← 双清 cookie

**2. 改造 libs/auth.ts**

- `resolveUserFromRequest`：
  - production：只读 `sso-access-token` cookie → parse JWT → 取 userNo
  - dev：先尝试 SSO cookie，回退 X-Mock-User header / mock-user cookie（保留现有逻辑）
- 删除现有 mock 用户表，新增 admin_users 表查询函数

**3. DB migrations（新增 2 个）**

- `0005_create_admin_users.sql`：admin_users 表 + seed lightmanlu 为 super admin（role='super_admin', departments=['*'], maxSecrecy=3）
- `0006_rename_audit_user_code.sql`：`audit_log.user_code → audit_log.user_no` + 老 mock 数据 backfill（虚拟 ID 前缀 'mock-'）

**4. AdminLayout 改造**

- 未登录访问任何页 → server-side redirect 到 /auth
- 顶部右侧：
  - dev：保留 UserSwitcher（mock + SSO 双源）
  - production：只显示 SSO `userCode` + 真"退出"按钮

**5. 现有 143 个测试不破坏**

- 测试运行环境 NODE_ENV='test'（按 dev 行为走），mock 路径保留
- 新增至少 8 个 SSO 测试：SungrowSSOProvider 类（已在 C 端测过，shape 一致即复用 mock）/ BFF exchange happy + iSungrow business-error-envelope 路径 / BFF refresh happy + expired / callback page parse code + write storage / resolveUserFromRequest 在 production 模式下只读 cookie / admin_users 查询

## Acceptance Criteria

- [ ] Stage B：`curl https://sso-sit.sungrow.cn/uaa/oauth/token ...` 用 admin 凭证返回有效 token（或明确知道 IAM 那边需要再修）
- [ ] 浏览器从 `http://10.14.4.114:3001/auth` 点 "使用 iSungrow 登录" → iSungrow SIT 页面 → 回 `/auth/callback?code=...&state=...` → 拿到 userNo → 跳 /books → 看到完整书目（按 admin_users 表的 lightmanlu 权限过滤）
- [ ] 删除 cookie 后访问 /books → 重定向 /auth
- [ ] dev 模式（NODE_ENV=development）`X-Mock-User: alice` 仍然能进 /books 看 alice 视角
- [ ] production 模式 `X-Mock-User: alice` 被忽略，必须走 SSO
- [ ] audit_log 写入 'upload' / 'update' / 'delete' 都用 SSO userNo（不是 mock 字符串）
- [ ] 现有 143 个测试全绿，新增 ≥8 个 SSO 测试全绿
- [ ] `pnpm --filter @readest/readest-admin lint && test && build` 全绿
- [ ] admin_users migration seed 装入 lightmanlu，super admin 权限正确

## Definition of Done

- 全部 AC 项打勾
- trellis-check 通过：spec 合规 / cross-layer drift / 单一可信源
- README 更新（admin app SSO 接入 + Stage B 凭证验证步骤）
- 提交 2-3 个 commit（migration / SSO 接入主体 / 测试与文档）
- 端到端 chrome 实测 SSO 全链路（不只 curl）— 上一个任务的教训

## Out of Scope

- impersonation 工具（管理员模拟普通用户视角）— P1+
- admin_users 管理 UI（增删改 admin） — P1+
- IAM role claim 接入 — 永不（用本地表）
- 多 admin app（如未来分 SunReader Admin / SunReader Editor 不同 client_id）— P1+
- mobile / PWA SSO — admin 不做移动端

## Technical Notes (kept)

## Technical Notes

- readest-app SSO 实现参考：
  - `apps/readest-app/src/libs/auth/SungrowSSOProvider.ts`
  - `apps/readest-app/src/libs/auth/sungrow-bff.ts`
  - `apps/readest-app/src/app/auth/page.tsx`
  - `apps/readest-app/src/app/auth/callback/page.tsx`
  - `apps/readest-app/src/app/api/auth/sungrow/exchange/route.ts`
  - `apps/readest-app/src/app/api/auth/sungrow/refresh/route.ts`
- iSungrow 业务错误码信封：HTTP 200 + `{code:'error', message}` — sungrow-bff.ts 已处理
- Next.js NEXT*PUBLIC*\* 必须 `process.env['LITERAL_KEY']` 才能 inline 到 client bundle
- 文档化对比：admin 是 server-rendered（next/headers 读 cookie），C 端是 client-rendered（localStorage + fetch）— session storage 选型可能不同

## Implementation Plan (proposed, refine via brainstorm)

**Stage B（先做，验凭证）**：

- 把 admin SSO 凭证写入 `apps/readest-admin/.env.local`
- 用 curl 或 readest-app 临时复用一下 admin 凭证打 IAM `/uaa/oauth/token` endpoint，验证 client_id + secret 是否真有效
- 输出：凭证有效性结论，是否需要找 IAM 修

**Stage A（主代码）**：

- 把 `SungrowSSOProvider` + `sungrow-bff` + auth pages + BFF routes 5 个文件 port 到 admin（路径平移）
- 重写 `libs/auth.ts` 的 `resolveUserFromRequest`：先读 SSO session cookie，回退到 mock（按 Q1 决策）
- AdminLayout 改成"未登录跳 /auth"
- 测试 + 端到端 chrome 验证
