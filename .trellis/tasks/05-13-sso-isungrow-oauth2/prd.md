# SSO 接入：iSungrow OAuth2 + 认证抽象层

## Goal

把 readest 现有的 Supabase Auth 体系改造为可插拔的 AuthProvider 抽象，落地两个 Provider 实现：

- **MockProvider**：本地开发用，填工号即可登录，便于业务功能（水印、权限、跨书搜索等）在拿到 SSO 测试凭证前并行推进
- **SungrowSSOProvider**：对接公司统一身份与访问管理平台（iSungrow），按 OAuth2.0 授权码模式完成登录/刷新/登出

抽象层在第一周做好，业务侧立刻能用 Identity（含 userCode / userNo / locale）开发；Sungrow 实现独立完成，凭测试凭证联调后即可切换默认 Provider。

## What I already know

### 业务上下文

- 项目代号「阳光读书」，员工内部刊物阅读 Web 应用
- 单人开发，先做 Web，手机端通过 Web 实现，跨设备接力靠 readest 现有 sync 能力
- SSO 凭证（测试环境）已申请到：client_id = `aidbdc9a3a1d1d4155bcb030a23e521fba`；client_secret 不入库，放 `.env.local`
- redirect_uri（测试）：`http://10.14.4.114:8081/auth/callback`

### SSO 协议（文档 §2 OAuth2 授权码模式）

- 授权码端点：`{BASE}/uaa/oauth/authorize?response_type=code&client_id&redirect_uri`
- token 端点：`{BASE}/uaa/oauth/token?client_id&client_secret&grant_type=authorization_code&code&redirect_uri`（POST）
- 解析 token：`{BASE}/uaa/parseJwt`（GET, `Authorization: Bearer <token>`）→ 返回 `{userCode, userNo, locale}`
- 刷新 token：`{BASE}/uaa/oauth/token?grant_type=refresh_token&client_id&client_secret&refresh_token`（POST）
- 退出：`{BASE}/uaa/logout?Referer=<redirect_uri>` — 文档明确：**只有主动退出才调，业务侧自动过期不调**
- 环境：测试 `sso-sit.sungrow.cn`，生产 `sso.sungrow.cn`（两套独立 client）
- 文档可选：本地可签 JWT，签名 key 是 `paperbee`（按需）

### 当前 readest 认证现状（apps/readest-app/src/）

- `context/AuthContext.tsx`（124 行）— Supabase Auth 包装
  - `AuthContextType.user: import('@supabase/supabase-js').User`
  - `token / refresh_token / user` 存 `localStorage`
  - `onAuthStateChange` 订阅 Supabase 会话变更
  - `logout()` 直接调 `supabase.auth.signOut()`
- `app/auth/page.tsx`（453 行）+ `callback/`、`recovery/`、`update/`、`error/`、`utils/{nativeAuth,appleIdAuth}.ts`
- `utils/supabase.ts` — Supabase client 工厂（env-driven）
- `utils/access.ts`（112 行）— 待查具体职责
- **111 处**对 `supabase.auth.*` / `AuthContext` / `useAuth` / `session.user` 的引用 — 改造影响面

### 已决策

- 抽象层 + Mock/Sungrow 双 Provider 并存（Mock 不上生产）
- Identity 字段约定：
  ```ts
  type Identity = {
    userCode: string; // 登录名（来自 parseJwt）
    userNo: string; // 工号（来自 parseJwt）— 水印用
    locale: string; // 用户选择的语言（来自 parseJwt）
    departments?: string[]; // 不在 SSO token 里，来源待定
    clearance?: number; // 不在 SSO token 里，来源待定
  };
  ```
- 凭证存放：`apps/readest-app/.env.local`（`.gitignore` 已覆盖 `.env*.local`）

## Open Questions（待 brainstorm）

1. ~~MVP 范围 / Supabase 处置策略~~ ✅ **完全移除**（ADR-1）
2. ~~Session 持久化方式~~ ✅ **localStorage 沿用**（ADR-2）
3. 退出流程：按 SSO 文档 §2.6 — 主动 logout 调 SSO `/uaa/logout`，被动过期不调（已写入 Requirements，无需另问）
4. 部门 / 密级信息来源 → **Out of Scope**（本期 Identity.departments / clearance 为空）
5. iSungrow 工作台免登入口 → **Out of Scope**（文档 §2.8 说接入 SSO 后零代码后续）
6. 测试账号 → Mock Provider 已覆盖本地开发；真实 SSO 联调由用户自行跟 IT 协调（流程问题，非技术决策）

## Decision (ADR-lite)

### ADR-2: Token 沿用 localStorage

- **Context**: access_token / refresh_token 存哪里？httpOnly cookie 最安全但需要 BFF 代理所有 API；localStorage XSS 风险高但与 readest 上游同步成本低
- **Decision**: 沿用 readest 现状，token 存 localStorage。Sungrow Provider 拿到 access_token / refresh_token / Identity 后写 localStorage（key 跟 readest 现有的一致：`token` / `refresh_token` / `user`，只是 `user` 内容从 Supabase User 换成 Identity）
- **Consequences**:
  - ✅ AuthContext 改造面最小，业务侧 `useAuth()` 接口零改动
  - ✅ 跟 readest 上游同步时不会因为存储模型分歧产生大量冲突
  - ⚠️ XSS 攻击可读到 token — 缓解措施：严格 CSP、依赖审计、禁用第三方脚本、内网部署降低受攻击面
  - ⚠️ token 暴露给所有同源 JS — 第三方 npm 包应过审

### ADR-1: 完全移除 Supabase Auth

- **Context**: readest 上游用 Supabase Auth 支持 OAuth/Email/OTP/Apple，但阳光读书是纯内网企业系统，登录入口只有 iSungrow SSO；Supabase 是 SaaS，内网部署根本连不上
- **Decision**: 本期完全移除 Supabase Auth 体系。删除 `utils/supabase.ts` 中 auth 用法、`auth/page.tsx` 里的 OAuth/Email/OTP/Apple 流程、`nativeAuth.ts`、`appleIdAuth.ts`；`AuthContextType.user` 类型从 Supabase `User` 改为自定义 `Identity`
- **Consequences**:
  - ✅ 架构干净，没有不会用到的代码
  - ✅ Bundle 体积减小（移除 `@supabase/supabase-js` auth 部分）
  - ⚠️ 与 readest 上游 fork 同步成本变高（每次 merge 都要处理 auth 文件冲突）
  - ⚠️ 业务侧 111 处 `useAuth()` 用法需逐个迁移到 Identity 字段（如 `user.id` → `user.userCode`），可通过 useAuth 返回值的兼容 shim 渐进迁移
  - ⚠️ Supabase 当前同时承担"用户进度/笔记/书签同步"后端 — Auth 移除后该 sync 暂时仍可走 Supabase；sync 后端迁移列为独立任务

## Requirements（evolving）

### 抽象层

- [ ] 定义 `AuthProvider` 接口（beginLogin / handleCallback / refresh / logout）
- [ ] 定义 `Identity` 类型（userCode / userNo / locale / departments? / clearance?）
- [ ] 通过 `process.env.NEXT_PUBLIC_AUTH_PROVIDER` 选择 Provider（`mock` | `sungrow`）

### AuthContext 改造

- [ ] `AuthContextType.user` 类型从 Supabase `User` 改为 `Identity`
- [ ] localStorage 存储（沿用 readest 现状）：`token` / `refresh_token` / `user`
- [ ] `useAuth()` 接口尽量保持向后兼容（提供 `user.id` 兼容 shim，指向 `userCode`），减少业务侧 111 处的迁移压力
- [ ] 监听 `storage` 事件实现**多 tab 状态同步**（一个 tab logout，其他 tab 也下线 — 沿用 readest 现状思路）
- [ ] **Silent refresh 并发去重**：用一个 in-flight Promise 锁，防止多 tab/多请求同时 refresh 撞掉单次有效的 refresh_token

### Mock Provider

- [ ] 表单输入 userCode/userNo → 直接生成假 Identity 写 localStorage
- [ ] 无任何服务端调用，便于无 SSO 凭证开发

### Sungrow Provider（前端）

- [ ] `beginLogin()`: 生成随机 `state`（写入 sessionStorage）→ 重定向到 `{BASE}/uaa/oauth/authorize?response_type=code&client_id&redirect_uri&state`
- [ ] `app/auth/callback/page.tsx` 改造：校验 `state` 防 CSRF → 调本应用 BFF `POST /api/auth/sungrow/exchange` → 拿 Identity 写 localStorage
- [ ] `logout({active: true})`: 清本地 → 跳转 `{BASE}/uaa/logout?Referer=...`
- [ ] `logout({active: false})`（token 过期被动失效）：仅清本地，**不调 SSO logout**（按文档 §2.6 要求）

### Sungrow Provider（后端 BFF — Next.js API routes）

- [ ] `POST /api/auth/sungrow/exchange`：接收 `{code}`，server-side 调 `/uaa/oauth/token` → `/uaa/parseJwt`，返回 `{accessToken, refreshToken, expiresAt, identity}`
- [ ] `POST /api/auth/sungrow/refresh`：接收 `{refreshToken}`，server-side 调 `/uaa/oauth/token?grant_type=refresh_token`，返回新 token bundle
- [ ] 凭证从 `process.env.SUNGROW_SSO_CLIENT_ID` / `SUNGROW_SSO_CLIENT_SECRET` / `SUNGROW_SSO_BASE_URL` 读取
- [ ] **`client_secret` 绝不暴露到前端 bundle**：所有持有 secret 的逻辑都在 API route（server-only）

### 移除 Supabase Auth

- [ ] 删 `utils/supabase.ts` 中 `supabase.auth.*` 用法（保留 sync 相关 client 工厂如有需要）
- [ ] 重写 `app/auth/page.tsx`：登录页只保留"使用 iSungrow 登录"按钮 + Mock 模式表单
- [ ] 删 `app/auth/recovery/`、`app/auth/update/`、`app/auth/utils/nativeAuth.ts`、`app/auth/utils/appleIdAuth.ts`
- [ ] 业务侧 111 处 `useAuth()` 引用按 shim 渐进迁移；硬依赖 Supabase `User` 字段的（如 `user.email`）需手动改

### 暴露给业务侧

- [ ] 水印组件未来可从 `useAuth().user.userNo` 取工号渲染（本任务只暴露接口，水印实现是另一个任务）

## Acceptance Criteria（evolving）

- [ ] Mock 模式：本地 `pnpm dev-web` 启动后，访问需登录页跳转到登录页；输入任意 `userCode/userNo` 后跳回原页且 `useAuth().user` 包含 Identity
- [ ] Sungrow 模式：本地 8081 启动，env 配 SIT 环境凭证后，能完成完整 SSO 流程（授权码 → token → parseJwt → 业务 session）
- [ ] 切换 Provider 只改 env 变量，业务代码零修改
- [ ] client_secret 不出现在前端 bundle 或任何 git 提交
- [ ] refresh_token 流程：access_token 过期前自动用 refresh_token 换新，失败则跳登录页
- [ ] 主动 logout 调用 SSO `/uaa/logout`；过期被动失效不调 SSO logout（按文档要求）

## Definition of Done

- Vitest 单测覆盖 `AuthProvider` 接口契约（Mock + Sungrow，Sungrow 用 fetch mock）
- 至少一组 Playwright/手测：Mock 模式 login → reload → 仍登录 → logout 走通
- `pnpm lint` / `pnpm test` / `pnpm test:browser` 绿灯
- README / DESIGN.md 不动；本任务的 PRD 即文档
- Rollback：把 env `AUTH_PROVIDER` 切回 `mock` 即可（生产环境 rollback 需 IT 把回调白名单还原，文档化在 task 完成笔记里）

## Out of Scope（explicit）

- 部门 / 密级数据接入（待主数据接口明确后单独任务，本期 Identity 里这两个字段先为空）
- iSungrow 工作台免登入口 URL（文档 §2.8 — 是 SSO 接入完成后零代码的事，留下任务但本期不做）
- 生产环境凭证申请与上线（等正式部署域名敲定后）
- Supabase 数据库（如已存的进度 / 笔记 / 书签）的去留 — 是另一个独立的 sync 后端迁移任务
- 水印 UI 组件实现（本任务只暴露 `userNo` 接口）
- 跨书搜索的密级过滤（依赖 clearance 字段，待数据来源明确）

## Technical Notes

### 关键文件

- `apps/readest-app/src/context/AuthContext.tsx` — 改造核心
- `apps/readest-app/src/app/auth/page.tsx` — 登录页 UI
- `apps/readest-app/src/app/auth/callback/page.tsx` — OAuth 回调
- `apps/readest-app/src/utils/supabase.ts` — 视范围决定是否删
- `apps/readest-app/src/app/api/` — 新增 sungrow BFF 路由

### 设计原则

- **client_secret 永远只在服务端**：浏览器只发授权码，后端 BFF 持有 secret 拿 token
- **Provider 接口要稳定**：之后若公司换 IDaaS 实现，只需新增 Provider 实现而不改业务
- **i18n locale 透传**：从 SSO 返回的 locale 应同步到 readest i18n state

### Provider 接口骨架（草案）

```ts
interface AuthProvider {
  readonly id: 'mock' | 'sungrow';
  beginLogin(returnTo: string): Promise<void> | void; // 前端发起登录
  handleCallback(searchParams: URLSearchParams): Promise<Identity>;
  refresh(refreshToken: string): Promise<TokenBundle>;
  logout(opts: { active: boolean }): Promise<void>; // active=true 才调 SSO /logout
}
type TokenBundle = { accessToken: string; refreshToken: string; expiresAt: number };
```

### 与 SSO 文档的对应

- 文档 §2.2 `/uaa/oauth/authorize` → `SungrowSSOProvider.beginLogin()`
- 文档 §2.3 `/uaa/oauth/token` → BFF `POST /api/auth/sungrow/exchange`
- 文档 §2.4 `/uaa/parseJwt` → BFF 内部调用，把 userCode/userNo/locale 写入业务 session
- 文档 §2.5 refresh → BFF `POST /api/auth/sungrow/refresh`
- 文档 §2.6 logout → BFF `POST /api/auth/sungrow/logout`（仅 active=true 时调）
- 文档 §2.7 locale 透传 → Identity.locale → 同步到 i18n store

### 风险

- **改造面 111 处**：业务侧 `useAuth().user.id` / `user.email` 等访问需逐个迁移到 Identity 字段。建议先在 `useAuth()` 返回值提供兼容 shim（`user.id = userCode`），再渐进迁移
- **Web/Tauri 同源策略**：Tauri 桌面端的 SSO 流程跟 Web 不同（桌面端通常用系统浏览器 + custom URL scheme），本期只覆盖 Web，桌面端先废 Supabase 流程留个登录占位
- **本机 IP 漂移**：测试机 IP 会变，要在 SSO 后台白名单加多个或换固定测试机
