# 登出后清除书库/书架缓存并返回登录页

## Goal

修复登出后 library / bookshelf 仍能看到上一个用户书籍的隐私 / 一致性缺陷。登出必须把内存与本地持久化中的书库相关状态清干净，再回到登录入口；下一次登录（同一用户或不同用户）首屏不应再看到旧数据。

## What I already know

### 现状链路

- 登出入口：`apps/readest-app/src/hooks/useUserActions.ts:12-16` 的 `handleLogout()`
- 触发位置：`apps/readest-app/src/app/user/components/AccountActions.tsx:38` 的 Sign Out 按钮
- 当前 `handleLogout` 做了：
  1. `setSettings({ keepLogin: false })`
  2. `auth.logout()` → `SungrowSSOProvider.logout()`（`apps/readest-app/src/libs/auth/SungrowSSOProvider.ts:241-256`）
     - 清 localStorage 的 `token` / `refresh_token` / `user`（`SungrowSSOProvider.ts:52-57`）
     - `window.location.href` 跳到 iSungrow SSO `/oauth2/logout?redirect_uri=/auth`
  3. `AuthContext.logout()`（`AuthContext.tsx:127-132`）把 React state 的 token/user 置 null
- 登录页：`apps/readest-app/src/app/auth/page.tsx`，按钮 "Sign in with iSungrow"
- 路由保护：`apps/readest-app/src/app/library/page.tsx:38-49`，无 user/token/appService 且 `keepLogin=true` 时延迟 1s 跳 `/auth?redirect=/library`

### 没被清的

- `useLibraryStore`（`apps/readest-app/src/store/libraryStore.ts:63-259`）：内存中的 `library: Book[]` / `libraryLoaded` / `visibleLibrary`
- `appService.saveLibraryBooks()` 持久化到本地（Tauri 文件系统 + Turso SQLite 副本）的整套书目元数据
- sync 状态（`apps/readest-app/src/services/sync/*` 的内部状态，正常运行时只在登录后被覆盖）
- 其他可能涉及用户态的 zustand store（`bookDataStore`、`readerStore`、`settingsStore` 中与具体书相关的部分）—— **待核实清单**

### 为什么会出现 bug

1. 登出后页面被跳到 iSungrow SSO 外部 endpoint，理论上 readest 内的 React state 会随浏览器导航被清空；但本地持久化层（Tauri SQLite / 文件）没人去清，下次启动应用时 `useLibraryStore` 的 hydration 会从本地把旧用户的书拉回来。
2. 在 SSO 跳出去之前的瞬间 / SSO 没成功跳出去时（如已被 iframe 拦截、登录态被服务器单方面失效后再点登出等），用户可见 library 仍在内存里。
3. 这是隐私 / 多账号场景下的数据泄漏问题。

## Assumptions (temporary)

- 登出语义应该是"清当前设备上一切本地书库 + 阅读偏好相关的痕迹"，不做按用户隔离（多账号本地共存目前并非产品目标，待用户确认）。
- 云端书目数据是真源，本地都是缓存；清掉本地不会导致用户书丢失（重新登录会通过 `useBooksSync.pullLibrary` 重新拉回）。
- 设置中跟用户绑定的偏好（阅读视图、字体等）也应一并清，待用户确认。
- 登出后应回到的是 readest 自己的 `/auth` 登录页（如果走 SSO 流程会自然走到那里），不需要新增 UI。

## Open Questions

仅列 Blocking / Preference 类、用户最有决策价值的问题：

- [x] **清除范围** → **方案 2**：清内存 store + 清本地书目元数据（SQLite/JSON）；保留已下载的 epub/pdf 二进制文件和阅读偏好。重新登录后通过 `pullLibrary` 从云端拉回真源；本地二进制可被复用。
- [x] **失败兜底** → **方案 2**：先本地清理 → `router.replace('/auth')` 把 readest UI 跳到登录页 → 然后 best-effort 异步打 SSO logout 请求；SSO 接口失败/超时不阻塞主流程。
- [x] **多账号场景** → **统一全清**：当前阶段不按 user_id 隔离本地缓存；登出即把本设备上一切书目相关本地数据清掉。后续若产品需要多账号设备共存再做。

## Requirements

- 登出动作必须在跳转 SSO 之前先完成本地清理，避免跳转失败后留下脏数据。
- 清理覆盖范围：
  - 内存：`useLibraryStore`（reset 到初始 state），其他与登录用户绑定的 zustand store（实现阶段盘点）。
  - 本地持久化：通过 `appService` 清掉书目元数据（Tauri 本地 JSON / Turso SQLite 副本）。
  - 不清：已下载到本地的 epub/pdf 二进制文件、阅读偏好（字号、视图、布局等）。
- 清理后流向：先 `router.replace('/auth')` 把 readest 内部 UI 跳到登录页（用户能立刻看到"已登出"），随后 best-effort 异步打 SSO logout 请求（成功失败都不阻塞主流程，也不弹错）。
- 重新登录后 library 首屏不应闪过任何旧数据（包括来自本地 hydration 的）。
- 当前阶段不按 user_id 隔离本地缓存，登出即"统一全清"书目相关本地数据。
- **Custom-asset stores 也纳入清理范围**（基于 PR1 audit 的补充决策）：`customDictionaryStore` / `customFontStore` / `customOPDSStore` / `customTextureStore` 在登出时也要清。理由：这些 store 持有用户专属内容（字典名、OPDS 源 URL、字体名等），多账号场景下属于隐私泄露面；云端 replica 是真源，下次登录可拉回；与 PRD 的"统一全清"原则一致。

## Acceptance Criteria

- [ ] **AC-1 多账号无残留**：用户 A 登录 → 看到书 → 登出 → 登录用户 B → library 首屏没有任何 A 的书。
- [ ] **AC-2 路由守卫生效**：登出后强行回到 `/library`（手输地址或后退）被挡回 `/auth`。
- [ ] **AC-3 本地数据真清掉**：登出后检查本地 SQLite / JSON 书目元数据为空；localStorage 的 `token`/`refresh_token`/`user` 为空；`useLibraryStore` 内存 state 已 reset。
- [ ] **AC-4 SSO 失败不卡死**：模拟 SSO logout 接口失败 / 超时 / 离线，UI 仍然能跳到 `/auth`，本地清理已完成。
- [ ] **AC-5 同账号重登不丢二进制**：用户 A 登出 → 再登录用户 A → 之前已下载的 epub/pdf 文件仍可直接打开（不需要重新下载）。

## Definition of Done

- 单测覆盖：`handleLogout` 调用了清理函数；`useLibraryStore` reset 行为正确。
- 手测覆盖：上述 Acceptance Criteria 4 条用例。
- lint / typecheck / build 通过。
- 不引入 backwards-compatibility 残留代码。

## Out of Scope (explicit)

- 多账号在同一台设备上本地并存（按 user_id 分目录隔离） — 后续如果产品需要再做。
- 云端账户删除 / 数据删除请求（GDPR/隐私"被遗忘"权）—— 与本任务无关。
- 阅读进度 / 高亮的"是登出清还是登录后再拉云端覆盖"的策略调整 —— 本任务先按"清掉，重新登录拉回"处理。

## Technical Approach

执行顺序（在 `handleLogout` 中重排 + 扩展）：

1. **本地清理（同步）**
   - `useLibraryStore.getState().setLibrary([])` + 把 `libraryLoaded` 置 false（或新增 `reset()` action）。
   - 调用 `appService.clearLocalLibraryMetadata()`（**新增**）：清掉本地 JSON / SQLite 中的书目元数据；保留二进制文件。
   - 盘点并 reset 其他用户绑定的 store（实现阶段做一次完整搜索 `persist(.*user|.*library|sync` 类 key）。
2. **认证态清理（同步）**
   - `AuthContext.logout()` 清 React state。
   - `SungrowSSOProvider` 内的 localStorage `token`/`refresh_token`/`user` 清掉。
   - **不**设置 `keepLogin: false`：本仓中 `keepLogin` 的语义是"未认证时是否自动跳 auth"（守卫 `library/page.tsx` 依赖 `keepLogin === true && !user` 才会 redirect），所以要保持 `keepLogin=true`，否则守卫失效导致 AC-2 不成立。
3. **UI 跳转（同步）**
   - `router.replace('/auth')`，不依赖 SSO 跳转。
4. **SSO logout best-effort（异步 fire-and-forget）**
   - 把原本的 `window.location.href = <sso_logout_url>` 改成异步 `fetch` 或隐藏 `<img>` / `<iframe>` 打一次 SSO logout endpoint；失败静默吞掉（最多 console.warn）。
   - 注意：如果 iSungrow 的 logout endpoint 必须靠浏览器 redirect 完成（依赖 cookie 第一方上下文），则改用隐藏 iframe + `referrerpolicy="no-referrer-when-downgrade"`，避免阻塞主线流。

新增/改动的代码点（粗粒度）：

- `apps/readest-app/src/store/libraryStore.ts`：暴露一个 `reset()` action（或直接复用 `setLibrary([])` + 把 `libraryLoaded` 置 false）。
- `apps/readest-app/src/services/` 下 `appService` 实现层（web / native / koplugin）：新增 `clearLocalLibraryMetadata()`；对未支持平台给 noop fallback。
- `apps/readest-app/src/hooks/useUserActions.ts`：`handleLogout` 重写为按上述执行顺序。
- `apps/readest-app/src/libs/auth/SungrowSSOProvider.ts`：把 `logout()` 中的 `window.location.href` 替换为 best-effort fetch + 主流程不阻塞。
- 测试：`apps/readest-app/src/__tests__/` 下加 `handleLogout.test.ts`（mock auth + libraryStore + appService，断言清理顺序与 router.replace 调用）。

## Decision (ADR-lite)

**Context**: 当前登出只清了认证 token；本地 `useLibraryStore` + Tauri/SQLite 书目元数据没清，导致登出后 library 首屏还能看到上一个用户的书，是隐私 / 多账号场景下的真 bug。同时 logout 依赖 SSO 跳转，跳转失败时用户体验是"按钮坏了"。

**Decision**:

- **范围**：清内存 store + 本地书目元数据；保留二进制文件 + 阅读偏好（方案 2）。
- **流程**：本地清理 → `router.replace('/auth')` → SSO logout best-effort 异步（方案 2）。
- **多账号**：当前阶段统一全清，不按 user_id 隔离。

**Consequences**:

- ✅ 修掉 library/bookshelf "登出仍可见旧用户书" 的 bug。
- ✅ SSO 基础设施抖动时仍能给用户明确的"已登出"反馈。
- ✅ 用户重登同账号时已下载的书文件可复用，省流量、体感快。
- ⚠️ SSO 服务端 session 在 best-effort 失败时可能短暂存活，但 readest 本地 token 已清，不影响 readest 自身安全；若服务端要求强一致，下一阶段再升级为方案 3（同步等接口）。
- ⚠️ 未来如要支持同一设备多账号本地缓存共存，需要重做存储层（按 user_id 分目录），届时本任务的"统一全清"会被替换为"清当前 user_id 那一份"。

## Technical Notes

- 关键文件：
  - `apps/readest-app/src/hooks/useUserActions.ts`
  - `apps/readest-app/src/context/AuthContext.tsx`
  - `apps/readest-app/src/libs/auth/SungrowSSOProvider.ts`
  - `apps/readest-app/src/store/libraryStore.ts`
  - `apps/readest-app/src/app/library/page.tsx`
  - `apps/readest-app/src/services/sync/*`
- 需要核实的待办：
  - 是否还有其他 zustand store / IndexedDB key / Tauri 路径需要纳入清理范围 —— 实现阶段再做一次完整盘点。
  - `appService` 是否已经暴露 "清所有本地书库" 的方法；如无则需新增。
