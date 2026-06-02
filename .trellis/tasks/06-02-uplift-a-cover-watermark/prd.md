# Epic A —— 封面 + 水印修复

> 父任务：`.trellis/tasks/06-02-platform-uplift/prd.md`（含完整架构/数据模型/设计约束）。本文件聚焦实现切片与验收。

## 目标

1. 用户端书库**封面正常显示**（含管理员推送的书）。
2. 阅读器**水印稳定显示**（刷新/翻页/换书不丢、位置正确）。

## 切片

### A1 前端封面兜底（用户端，test-first）

- 文件：`apps/readest-app/src/components/BookCover.tsx:71-112`
- 现状 bug：`src={book.metadata?.coverImageUrl || book.coverImageUrl!}` 两 URL 皆空时把 `undefined` 传 Next `<Image>`。
- 改：先算 `const coverUrl = book.metadata?.coverImageUrl || book.coverImageUrl;`，`coverUrl` 为空时**直接渲染 fallback**（不挂 `<Image>`）；非空才渲染 `<Image src={coverUrl}>`。crop 与 fit 两分支同此。
- 先加失败测试（`src/__tests__/.../BookCover.test.tsx`）：无封面 URL 时不应渲染 `img`、应渲染 fallback；onError 时回退。

### A2 管理端封面抽取管线

- 上传链路 `apps/readest-admin/src/app/api/admin/books/route.ts` + `libs/books.ts` + `libs/storage.ts`。
- 从上传文件抽封面：EPUB 内嵌封面；PDF 渲染首页为图；CBZ 首图。存 MinIO `books/cover/{hash}.{ext}`，写 `books.coverKey`（字段已存在，当前闲置）。
- 提供存量回填：脚本或 `POST /api/admin/books/:id/cover`（重新抽取）。
- 详情页/列表页展示真实封面（替换 128×160 占位）。
- 设计走 SGTP；不破坏哈希去重幂等逻辑。

### A3 封面同步到用户端

- Supabase `books` 加 `cover_url`（migration）。
- `apps/readest-admin/src/libs/syncWorker.ts:transformAdminBookForSupabase` 增 `cover_url`（由 coverKey 生成可访问 URL —— 复用现有 binary 代理/预签名策略）。
- 用户端：`bookService.ts` / `BookCover.tsx` 优先用 `book.coverImageUrl`（远端）→ 本地导入回填后再用本地。确认远端 URL 在 web/tauri 都可加载（跨域/CSP）。

### A4 水印修复

- 文件：`apps/readest-app/src/app/reader/components/WatermarkOverlay.tsx`、`context/AuthContext.tsx`、`reader/components/FoliateViewer.tsx`。
- **先复现**：浏览器打开阅读器，确认具体表现（不显示 / 位置错乱 / 特定书）。
- 最可能：鉴权竞态（`WatermarkOverlay.tsx:182` user 未加载完即 `return null`）。修法：AuthContext 暴露 `isIdentityLoading`，或 WatermarkOverlay 在 user 由 null→非 null 时重渲染；必要时校验定位上下文（父容器 `position:relative`）与 SVG `patternTransform` 兼容。
- 回归测试覆盖：竞态恢复、z-index、主题反应。

## 验收（须浏览器实测，非仅 lint/test）

- [ ] 库页书封面正常显示；管理员上传并同步的书在用户端也有封面。
- [ ] 无封面源的书显示标题/作者 fallback，不报错、不空白破图。
- [ ] 阅读器水印稳定显示，刷新/翻页/换书不丢、覆盖整个阅读区、位置正确。
- [ ] `pnpm test` / `pnpm lint` / `pnpm fmt:check` 通过；E-ink + RTL 检查通过。

## 依赖与顺序

A1（独立，先做，快速兜底）→ A4（复现+修，独立）→ A2 → A3（A2 前置）。A2/A3 跨管理端+同步，改动较大。
