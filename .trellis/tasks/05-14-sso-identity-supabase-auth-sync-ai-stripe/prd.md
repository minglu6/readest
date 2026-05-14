# SSO Identity 替换 Supabase Auth 为 sync 后端唯一身份源

## Goal

把 Sungrow SSO 的 `Identity` 提升为应用的唯一身份源，让 server-side API route 用 Sungrow access_token 校验、用 `userNo` 作为业务主键访问 Supabase，从而让 SSO 登录后的 sync / storage / 翻译 等功能能在 SIT 环境下正常工作。完成后 `useSync.ts` 中临时降级的 sync 401 静默逻辑回归"token 真过期才踢人"的语义。

## Scope（用户已确认）

### 保留并改造的后端路由

| 路由                            | 文件                                                   | 作用                                |
| ------------------------------- | ------------------------------------------------------ | ----------------------------------- |
| Sync replicas (GET/POST)        | `src/pages/api/sync/replicas.ts`                       | books/notes/configs 的 CRDT sync    |
| Sync 老路径 (GET/POST)          | `src/pages/api/sync.ts`                                | 历史 sync 接口（兼容 readest 上游） |
| Storage upload                  | `src/pages/api/storage/upload.ts`                      | 书籍文件上传 R2/S3，写 `files` 表   |
| Storage download                | `src/pages/api/storage/download.ts`                    | 书籍文件下载                        |
| DeepL 翻译代理                  | `src/pages/api/deepl/translate.ts`                     | 阅读器划词翻译                      |
| **SSO BFF**（已有）             | `src/app/api/auth/sungrow/{exchange,refresh}/route.ts` | 不需要改                            |
| **kosync 代理**（已有，无身份） | `src/pages/api/kosync.ts`                              | LAN 校验，不受影响                  |

### 删除的后端路由 + 对应 Supabase 表 + 前端入口

| 路由 / 表            | 文件                                                                        |
| -------------------- | --------------------------------------------------------------------------- |
| AI chat + embed      | `src/app/api/ai/chat/route.ts`, `src/app/api/ai/embed/route.ts`             |
| Edge TTS             | `src/app/api/tts/edge/route.ts`                                             |
| Stripe 全套          | `src/app/api/stripe/{check,checkout,portal,webhook}/route.ts`               |
| Apple / Google IAP   | `src/app/api/{apple,google}/iap-verify/route.ts`                            |
| Book shares 全套     | `src/app/api/share/*`, `src/libs/shareServer.ts`                            |
| User delete          | `src/pages/api/user/delete.ts`（SSO 场景账号由 IT 管理，自助注销无意义）    |
| **Supabase 表 drop** | `customers`, `subscriptions`, `plans`, `book_shares`                        |
| **前端入口删除**     | Stripe 付费 UI、AI Assistant、Edge TTS 选项、分享按钮、设置页"注销账号"按钮 |

## Decision (ADR-lite)

### ADR-1: 业务范围仅保留 sync + storage

- **Context**: 二开内网企业项目，readest 上游的 SaaS 路由（Stripe / IAP / share / AI / TTS）不适用
- **Decision**: 本期只保留 sync (replicas + 老 sync) + storage (upload/download)；其余路由 + 表 + UI 全部删除
- **Consequences**:
  - ✅ 改造面骤减（11 个 server route 砍到 4 个）
  - ✅ 减少 4 张 Supabase 表
  - ⚠️ 跟 readest 上游 fork 同步时冲突会大（每次 merge 都要 reject 上游的付费/分享相关变更）

### ADR-2: 保留 Supabase 作 DB 后端，拆 Supabase Auth

- **Context**: Supabase Auth (JWT 校验 + RLS) 跟 Sungrow OAuth2 是两套独立的身份体系；但 Supabase 的 PostgreSQL + CRDT RPC + RLS 已经在用，且内网假设可达
- **Decision**: 拆掉 `supabase.auth.getUser(token)`，保留 Supabase JS 客户端作为 DB 访问层。所有 API route 改为：
  1. server 端校验 Sungrow access_token → 拿到 Identity
  2. 用 `SUPABASE_SERVICE_ROLE_KEY` 创建 Supabase admin 客户端（绕过 RLS）
  3. 应用层显式 `.eq('user_id', identity.userNo)` 做用户隔离
  4. RLS 表保留 default deny 策略作兜底（service role 绕过）
- **Consequences**:
  - ✅ 不需要 mint Supabase Custom JWT（少一份 token）
  - ✅ Supabase JS 客户端用法零改造，只换初始化方式
  - ⚠️ 安全风险集中到应用层：任何 query 漏写 `.eq('user_id', ...)` 都会泄露数据 — 缓解：写一个 `withUserContext(userNo, fn)` helper 强制注入；CI 加 grep 检查
  - ⚠️ SUPABASE_SERVICE_ROLE_KEY 必须只在 server 进程持有

### ADR-3: 用户主键 = userNo

- **Context**: Sungrow Identity 含 `userCode`（登录名）和 `userNo`（工号）
- **Decision**: 所有业务表（`replicas`, `files`）的 `user_id` 列存 `userNo`（text）
- **Consequences**:
  - ✅ 工号唯一稳定（HR 视角，离职不复用），审计追溯一致
  - ⚠️ DB 直接 SELECT 看到工号不直观，要联 user 维度表查 userCode/姓名（本期暂不建该表）

### ADR-4: server token 校验 = parseJwt + 进程内 5min 缓存

- **Context**: 每个 API route 都要校验 Bearer token；纯 parseJwt 每次 ~30-100ms，本地解 JWT 有 signing-key 泄漏伪造风险
- **Decision**: 在 `src/utils/access.ts` 引入 module-level `Map<accessToken, {identity, expireAt}>`（TTL 300s）+ 简单 LRU。miss 时调 `callParseJwt`（复用 `src/libs/auth/sungrow-bff.ts` 现成实现）。
- **Consequences**:
  - ✅ 命中 < 1ms；常见 sync 多路并发请求只验一次
  - ⚠️ token 被 IdP 撤销后最迟 5min 内生效（业务可接受）
  - ⚠️ Cloudflare Worker 多实例下缓存不共享（每实例独立 Map）— 不影响正确性，只是命中率略低
  - ⚠️ Next.js dev mode hot reload 会清缓存 — 影响开发体验可忽略

### ADR-5: 完全删除 MockAuthProvider

- **Context**: PR1 引入的 MockAuthProvider 是 SSO 凭证未到位时的过渡方案；现在 SSO 已联调，二开项目无离线开发需求
- **Decision**: 删除 `MockAuthProvider.ts` 及相关单测；`AuthProviderId` 类型坍缩为 `'sungrow'` 单值；可考虑进一步把 `AuthProvider` 抽象接口去掉，让 `SungrowSSOProvider` 直接作为唯一实现导出
- **Consequences**:
  - ✅ 代码量 -150 行，AuthProvider 抽象层可化简
  - ⚠️ 开发本机必须在公司内网才能登录调试（已确认接受）
  - ⚠️ 单测仍用 fetch mock + stubEnv 模拟 Sungrow 响应

## Requirements

### 服务端 token 校验改造

- [ ] `src/utils/access.ts` 新增 `verifySsoAccessToken(token: string): Promise<Identity | null>`，含 5min 缓存
- [ ] `validateUserAndToken(authHeader)` 重写：返回 `{ identity, token } | {}`（接口可保持 `{user, token}` 兼容，让 `user.id = identity.userNo` shim）
- [ ] 移除 `supabase.auth.getUser` 调用、`createSupabaseClient(token)` 用法

### Supabase admin 客户端

- [ ] 新增 `src/utils/supabaseAdmin.ts` 工厂（用 `SUPABASE_SERVICE_ROLE_KEY`）
- [ ] 引入 `withUserContext(userNo, fn)` 类型化 helper，强制注入 user_id 过滤
- [ ] CI grep 检查：`.from('replicas')` 后必须跟 `.eq('user_id'`

### Schema 迁移

- [ ] Migration: `replicas.user_id` 类型 `uuid` → `text`（content 改存 userNo）
- [ ] Migration: `files.user_id` 类型 `uuid` → `text`
- [ ] Migration: drop tables `customers`, `subscriptions`, `plans`, `book_shares`
- [ ] Migration: drop / 改写 RLS 策略（保留 default deny；service role 自动绕过）
- [ ] Migration: 改 `crdt_merge_replica` RPC 的 `p_user_id` 参数类型 uuid → text

### 路由清理

- [ ] 删 `src/app/api/{ai,tts,stripe,apple,google,share}/**`
- [ ] 删 `src/libs/shareServer.ts`
- [ ] Storage routes 改造（`upload.ts` / `download.ts`：`user.id` → `identity.userNo`，文件 key 前缀同改）
- [ ] Sync routes 改造（`replicas.ts` / `sync.ts`：同上）
- [ ] DeepL route 改造（`deepl/translate.ts`：换 Identity 校验，无 user_id 关联表）
- [ ] User delete route 删除 + 设置页"注销账号"按钮删除

### 前端清理

- [ ] 删 `MockAuthProvider`、相关单测
- [ ] 简化 `AuthProviderId` 类型 + `getAuthProvider` 工厂
- [ ] 登录页删 Mock UI（PR4 的占位 Mock 表单）
- [ ] 删除付费 / AI / TTS / 分享相关 UI 入口
- [ ] `useSync.ts` 恢复"401 → keepLogin=false + navigateToLogin"的踢人逻辑（仅当本任务的 server 端真正实现了 token 校验后）

### 测试

- [ ] 新增 `verifySsoAccessToken` 单测：cache hit / miss / 过期 / parseJwt 失败 / 并发去重
- [ ] 改造 sync routes 单测：Sungrow Identity 校验 happy path + 401
- [ ] 删除被删路由的所有单测

## Acceptance Criteria

- [ ] Sungrow SIT 登录后访问首页，sync 不再 401，能拉取/推送 books / notes / configs
- [ ] 登录用户上传一本书（storage upload）→ 刷新页面能在书库看到 → 删除后下次同步从其他设备看不到该书
- [ ] Token 撤销后 5min 内 API 全部 401
- [ ] `grep -r MockAuthProvider src/` 无结果
- [ ] `pnpm lint` / `pnpm test` 绿灯
- [ ] `useSync.ts` 静默降级代码已回退为 navigateToLogin

## Definition of Done

- 所有改造路由的 Vitest 单测齐全
- 至少一组手测：SSO 登录 → 上传书 → reload 仍能看到 → 主动 logout → 跳 SSO `/uaa/logout`
- `pnpm lint` / `pnpm test` / `pnpm test:browser` 绿灯
- DB migration 在本机 Supabase 上 apply 通过；rollback SQL 也准备
- 本任务 PRD 即文档

## Out of Scope

- Sungrow 生产环境上线
- 跨书搜索、密级过滤、部门数据（依赖 clearance/departments 字段）
- 水印 UI 组件（独立任务）
- AI / TTS / Stripe / IAP / 分享功能的"是否未来重新接入"（不在本期，未来再说）
- Cloudflare Worker 多实例缓存共享（KV / Durable Objects）— 接受单实例 cache 命中率
- 自建 user 维度表（userNo ↔ userCode/姓名映射）

## Technical Notes

### 关键文件

- `src/utils/access.ts` — token 校验入口（重写核心）
- `src/utils/supabase.ts` — 现有 client 工厂（保留）
- `src/utils/supabaseAdmin.ts` — 新建 admin 工厂（service role）
- `src/libs/auth/sungrow-bff.ts` — 已有 `callParseJwt` 可复用
- `src/pages/api/sync/replicas.ts`, `src/pages/api/sync.ts`, `src/pages/api/storage/{upload,download}.ts` — 改造对象
- `src/hooks/useSync.ts` — 恢复踢人语义
- DB migrations: 待新建 `supabase/migrations/<timestamp>_sso_userno_pivot.sql`

### Sungrow doc 引用

- §2.4 `/uaa/parseJwt` — server 校验 token 入口
- Identity 字段：`userCode`、`userNo`、`locale`

### 风险

- **`SUPABASE_SERVICE_ROLE_KEY` 一旦泄漏 = 任意读写 DB** → 严格 server-only，env 模板加红色警告，CI 检查不要被 `NEXT_PUBLIC_` 前缀
- **应用层漏过滤 user_id = 数据泄漏** → `withUserContext` helper 强制 + CI grep 检查
- **DB migration 不可逆**：drop table / 改主键类型；本期假设无存量用户故无需保数据；上线前 dump 一次以防
- **Cloudflare Workers 部署下 Map 不持久**：每 worker instance 独立，启动时空 cache → 接受冷启第一波 parseJwt 调用

## PR 切分计划

### PR1 — server 端 Identity 校验 + Supabase admin 客户端

- 新增 `verifySsoAccessToken` + 进程内缓存 + 单测
- 重写 `validateUserAndToken`（保留 `{user, token}` 接口形状，让调用方零改动）
- 新建 `supabaseAdmin.ts` + `withUserContext` helper
- 不动业务 routes，仅在 access.ts 完成切换 — 此时 routes 调用应该都 401（因为旧 `createSupabaseClient(token)` 还在依赖 Supabase JWT）— **故 PR1 是临时不可用状态，必须紧跟 PR2**

### PR2 — Sync + Storage 路由迁移到 Identity

- `src/pages/api/sync/replicas.ts` / `sync.ts` / `storage/upload.ts` / `storage/download.ts` 改用 admin client + identity.userNo
- DB migration: replicas.user_id + files.user_id 改 text + RLS 调整 + crdt_merge_replica RPC 签名
- 单测改造 + 端到端手测
- `useSync.ts` 恢复 navigateToLogin
- **PR1 + PR2 合并后系统恢复可用**

### PR3 — 路由 / 表 / 前端清理

- 删 ai / tts / stripe / iap / share routes + 表 + 前端入口
- 删 MockAuthProvider + 简化 AuthProvider 抽象
- 简化登录页（去掉 Mock UI）
- Migration: drop tables
- 全量 lint/test 验证

### 顺序约束

PR1 → PR2（解阻塞）→ PR3（清理）。PR1 和 PR2 应尽量在一个 review 周期内连续合，避免 dev branch 长期处于 sync 不可用状态。如可合并就合成一个 PR。

## Research References

（本任务内决策都在领域常识范围内，未启动 trellis-research 子代理；如 PR2 实现期遇到 Supabase RLS / Service Role 边界问题再补 research）
