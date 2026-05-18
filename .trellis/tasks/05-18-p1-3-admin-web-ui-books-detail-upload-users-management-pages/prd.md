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

## Assumptions (待 brainstorm 收敛)

- 单 admin SPA，左侧 sidebar + 顶部 user switcher
- 所有变更操作（编辑 metadata / 删除 / 切换可见性）走二次确认 modal
- 上传走单文件（hash 去重已经在后端实现），不做断点续传 / 批量上传
- 用户管理 = 只展示 mock 用户列表（admin/alice/bob），不做增删（真用户管理依赖 SSO，留到 P0-1 之后）

## Open Questions

待 brainstorm：

- Q1: 是否需要 audit 日志查看页？还是先放到详情页"修改历史" tab？
- Q2: 用户列表页 P1-3 做还是延后到 P0-1 之后再做（届时有真用户）？
- Q3: 详情页编辑模式是 inline（点字段直接编辑）还是单独 `/books/[id]/edit` 路由？
- Q4: 上传页是 modal 浮层还是独立路由 `/books/new`？
- Q5: 删除是软删除（标记 deleted_at）还是硬删？现有 schema 需要扩字段吗？

## Requirements (evolving)

### MVP 必做

- **布局层**
  - `<AdminLayout>` 全局壳：左 sidebar（导航：书库 / 审计 / 用户）+ 顶部 bar（当前用户名 + mock 用户切换下拉 + 登出占位）
  - 路由级 layout.tsx 注入

- **页面**
  - `/books`（已完成，**仅顺手补 layout 接入**）
  - `/books/[id]` 详情页：metadata 字段全展示、封面预览、下载按钮、编辑入口、删除按钮、（可选）修改历史
  - `/books/new` 或 modal 上传：选 PDF → 填 metadata（title/author/secrecy/department/category）→ 上传，进度反馈
  - `/books/[id]/edit` 或 inline 编辑：title / author / secrecy / department / category 字段
  - `/audit` 审计日志（依赖 Q1 结果）
  - `/users` 用户列表（依赖 Q2 结果）

- **交互**
  - 删除前二次确认 modal
  - 上传中断网/失败友好提示
  - 编辑 metadata 后乐观更新 + 失败回滚
  - 表单字段错误态走 Input 组件 §9.1 7 态色

### MVP 不做（Out of Scope）

- 真实 SSO 接入（依赖 P0-1）
- 真实用户增删改（依赖 P0-1）
- 批量上传 / 断点续传
- 转换 job 监控（P3-1 之前没数据）
- 国际化（i18n 留在主 app；admin 中文硬编码先行）
- 移动端响应式（admin 默认桌面端使用）
- DRM / 水印（P4-2）
- 资料关联 iSungrow deep link（P4-1）

## Acceptance Criteria (evolving)

待 brainstorm 收敛 5 个 Open Question 后再固化。先放占位：

- [ ] 浏览器从 `http://localhost:3001` 进入，登录占位 / mock 用户切换后能看到全部页面
- [ ] 完整走通"上传一本新书 → 列表里能看到 → 详情页能看到 metadata → 编辑 secrecy → 切换 mock 用户 alice 后可见性变化符合预期 → 删除 → 列表里消失"
- [ ] 所有交互严格遵守 `.trellis/spec/readest-admin/frontend/` 8 个规范文件
- [ ] 0 hardcoded SGTP token（颜色 / 间距 / 字号必须走 tokens.ts / tailwind config）
- [ ] 0 hardcoded 密级标签（走 business.ts SECRECY_LEVELS）
- [ ] `pnpm --filter @readest/readest-admin test` 全绿（每个新页面至少 1 个 happy path + 1 个 边界态测试）
- [ ] `pnpm lint` 全绿
- [ ] `pnpm build` 在 admin app 上成功

## Definition of Done

- 全部 MVP 页面在浏览器实测可用（mock 用户视角切换、CRUD 链路、错误态）
- 单测覆盖新组件 + 关键 hook
- 至少 1 个 integration 测试覆盖 "上传 → 编辑 → 删除" 全链路
- trellis-check 自检通过：spec 合规 / cross-layer drift / 业务术语单一可信源
- 文档：admin README 更新使用说明

## 拆分建议（待 brainstorm 验证）

P1-3 工作量较大，可能切成多个 PR：

- **P1-3a**: AdminLayout + 详情页填实
- **P1-3b**: 上传页 + 编辑
- **P1-3c**: 删除 + 审计 / 用户面板（依赖 Q1/Q2 结果）

每个 sub-task 自带独立 PRD + jsonl，本 PRD 是 epic 入口。
