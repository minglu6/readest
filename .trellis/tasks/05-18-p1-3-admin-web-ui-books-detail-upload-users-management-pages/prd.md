# P1-3 Admin Web UI: Books Detail / Upload / Users / Audit Management Pages

## Goal

把 SunReader Admin 从「只有 `/books` 列表页 + curl/Postman 演示」推进到「企业管理员可以在浏览器里完成全部资料库日常运维」。

P0-2 已经把后端骨架立起来（4 张表 + REST + OPDS + mock 鉴权 + 9 个 SGTP 原子组件）；P1-3 在**不引入新后端能力**的前提下，把现有 API 全部接上可视化页面，让管理员告别命令行。

## What I already know

### 来自代码勘察

- admin app 既有结构：
  - `/books` 列表页（已完成，SGTP §8 4 区结构 + 8 原子组件）
  - `/books/[id]` 详情页（**占位骨架已存在**，需填实）
  - REST API：`POST /api/books` 上传去重、`GET /opds/v1/feed` 订阅 feed、`GET /api/file/[hash]` 下载（已实现，鉴权完整）
  - DB schema：`books / book_metadata / audit_log / conversion_jobs` 4 表
  - mock 鉴权：`X-Mock-User` header，硬编码 admin/alice/bob
- SGTP UI 规范沉淀完整：`.trellis/spec/readest-admin/frontend/` 8 个 md（tokens / buttons / forms / tables / page-patterns / workflow-rules / ai-generation）— **本任务必须严格遵守**
- 业务术语单一可信源：`apps/readest-admin/src/libs/business.ts` SECRECY_LEVELS (公开/一般/重要/核心 = 0/1/2/3)
- 既有 9 原子组件可直接复用：Button / Input / Table / Pagination / StatusTag / SecrecyBadge / IconButton / icons / format utils

### 来自上游决策

- P0-1 SSO 接入与本任务**解耦**：本任务继续用 X-Mock-User，page header 显示当前 mock 用户 + 切换下拉
- audit_log / conversion_jobs 两张表 P0-2 已建表但无业务代码，本任务**只读不写**（查看面板）
- 转换 worker（P3-1）单独排期，本任务不触发转换

## Decisions (ADR-lite)

**Q1 audit 面板** → **不做 UI**。删除/编辑/上传都写入 `audit_log` 表，但 P1-3a 不暴露查看 UI。后续 P1-3b/c 再做（看真实需求）。

**Q2 users 面板** → **不做**。mock 用户切换由 `AdminLayout` 顶部下拉承担（admin/alice/bob 三选一），不需要独立列表页。真用户管理依赖 P0-1。

**Q3 编辑 UX + Q4 上传 UX** → **统一用 right-side drawer**（SGTP §8 偏好）。提取 `<BookFormDrawer>` 公用组件，上传场景 = 新建（empty form + file picker），编辑场景 = 预填字段 (无 file picker，metadata-only)。两者复用同一表单。

**Q5 删除策略** → **硬删 + audit 快照**。保持现有 schema（books 无 deleted_at，audit_log.bookId 用 set null）。删除前把 book + metadata snapshot 写到 `audit_log.details` JSONB，进可追溯、退可从 audit 手动恢复。不改 schema、不改查询。

## Requirements (MVP — P1-3a 单 PR)

### 布局层

- `<AdminLayout>` 全局壳，注入到 `app/layout.tsx`：
  - 左 sidebar：当前阶段单条目"书库"（其他面板下次再加）
  - 顶部 bar：当前 mock 用户名 + 切换下拉（admin / alice / bob）+ "退出"占位（onClick 暂时无操作）
  - 切换 mock 用户走 cookie/localStorage（覆盖 X-Mock-User），刷新页面即生效

### 页面

- `/books`（已完成）— 顺手接入 `<AdminLayout>`，不改业务
- `/books/[id]` 详情页填实：
  - 左：封面预览 + 文件元信息（hash / 大小 / 格式 / 上传时间）
  - 右：metadata 卡片（标题 / 作者 / 分类 / 密级 / 部门 / 角色 / 描述 / 发布时间）
  - 操作栏：下载（用现有 presigned URL）/ 编辑（打开 BookFormDrawer）/ 删除（确认 modal → 调 DELETE API → 跳回 /books）
- 右侧 `<BookFormDrawer>` 抽屉（双用途）：
  - 创建模式：file picker (必填) + 全套 metadata 输入
  - 编辑模式：无 file picker，预填现有 metadata（hash/format/fileSize 只读展示）
  - 提交 → 调 POST/PUT API → 关闭 drawer → 刷新 server data

### API（后端补齐）

- `DELETE /api/books/[id]`：写 audit + 删 MinIO 对象 + 删 books/book_metadata 行（cascade）
- `PUT /api/books/[id]`：更新 metadata（title/author/secrecy/departments/category/description/requiredRoles）+ 写 audit
- `POST /api/books`（已存在）顺手写 audit "upload"

### 交互

- 删除前二次确认 modal（"将永久删除「《书名》」，操作不可撤销"）
- 编辑 / 上传 submit 时 drawer footer 显示 spinner，失败展示错误信息（走 Input §9.1 error 态）
- 删除/编辑成功后 toast 提示（如果 SGTP 规范有 toast 原子组件则用，否则用 InfoMessage 占位）

## Out of Scope（P1-3a 不做）

- audit 查看页 / users 列表页（明确延后）
- 真实 SSO（P0-1）
- 真实用户管理（P0-1 之后）
- 批量上传 / 断点续传 / 拖拽上传
- 转换 job UI（P3-1）
- i18n（保持中文硬编码）
- 移动端响应式
- DRM / 水印 / iSungrow deep link（P4）
- 软删 + trash bin UI
- 修改历史 tab（audit 表写入但无 UI）

## Acceptance Criteria

- [ ] `pnpm --filter @readest/readest-admin dev` 启动后浏览器进入 http://localhost:3001 看到 AdminLayout 壳 + /books 表格
- [ ] 顶部用户下拉切到 alice 后刷新，列表过滤变成 alice 可见的 2 本书；切回 admin 看到 3 本
- [ ] 点列表行进 `/books/[id]` 看到完整 metadata + 封面占位 + 3 操作按钮
- [ ] 列表/详情点"上传"或"编辑"打开 right-side drawer，关闭按钮 + ESC 都能关
- [ ] 上传 drawer 提交一本新书后 drawer 关闭、列表刷新、新书显示在表格里
- [ ] 编辑 drawer 改密级提交后 detail 页字段更新、audit_log 写入一条 'update' 记录
- [ ] 删除走确认 modal、确认后调 DELETE → 跳回 /books → 新书消失、audit_log 写入一条 'delete' 记录（含 metadata snapshot）
- [ ] 严格遵守 `.trellis/spec/readest-admin/frontend/` 全部规范（grep 检查 0 hardcoded brand hex + 0 hardcoded 密级标签）
- [ ] `pnpm --filter @readest/readest-admin test` 全绿（新增至少 4 测试：BookFormDrawer happy + error / DELETE handler / mock user switch）
- [ ] `pnpm --filter @readest/readest-admin lint` + `pnpm --filter @readest/readest-admin build` 全绿
- [ ] e2e 走通"切到 admin → 上传 → 编辑 → 删除"全链路（手测 + 1 integration test）

## Definition of Done

- 全部 AC 项打勾
- trellis-check 通过：spec 合规 / cross-layer 一致性 / 业务术语单一可信源 / 测试覆盖
- README 更新（admin app 新增功能）
- 提交切到 1 commit 或 2 commit（schema 不变所以无 migration commit）

## Technical Approach

- 新建文件：
  - `apps/readest-admin/src/components/AdminLayout.tsx`
  - `apps/readest-admin/src/components/BookFormDrawer.tsx`（drawer 原子组件 + book 表单一体）
  - `apps/readest-admin/src/components/ConfirmDialog.tsx`（删除确认 modal 通用）
  - `apps/readest-admin/src/components/UserSwitcher.tsx`（顶部 mock 用户下拉）
  - `apps/readest-admin/src/app/books/[id]/BookDetailClient.tsx`（详情页客户端交互层）
  - `apps/readest-admin/src/app/api/books/[id]/route.ts`（DELETE + PUT）
- 修改：
  - `apps/readest-admin/src/app/layout.tsx`（接 AdminLayout）
  - `apps/readest-admin/src/app/books/[id]/page.tsx`（填实）
  - `apps/readest-admin/src/libs/auth.ts`（mock user cookie 解析）
  - `apps/readest-admin/src/libs/books.ts`（新增 deleteBook / updateBookMetadata）
  - `apps/readest-admin/src/libs/audit.ts`（新增 — 写 audit 行的 helper）
- 端到端遵循 `.trellis/spec/readest-admin/frontend/` 8 个文档（tokens / buttons-icons / forms / tables / page-patterns / workflow-rules / business-glossary）
- 业务术语严格走 `libs/business.ts` 单一可信源
