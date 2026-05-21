# 用户端禁止导出 + 阅读时显示水印

## Goal

在用户端阅读 readest-app 中：(1) 禁掉对外导出功能（书本文件 / 注解 / 复制等），防止集中管理的电子书被二次分发；(2) 阅读视图上叠加用户身份水印，让截图 / 录屏可溯源到具体阅读者。两件事都是为了配合企业 / SSO 场景下"书是公司提供、阅读权限到人"的合规需要。

## What I already know

### 现有导出表面（来自代码探索）

| 文件                                                           | 行      | 入口                                                 | i18n key                                                 |
| -------------------------------------------------------------- | ------- | ---------------------------------------------------- | -------------------------------------------------------- |
| `src/app/reader/components/sidebar/BookMenu.tsx`               | 203     | "Export Annotations" 菜单                            | `Export Annotations`                                     |
| `src/app/reader/components/annotator/Annotator.tsx`            | 911     | `appService.saveFile()` 落盘笔记                     | —                                                        |
| `src/app/reader/components/annotator/ExportMarkdownDialog.tsx` | 676-691 | 整个导出 dialog（markdown/plaintext）                | `Export` / `Export as Plain Text` / `Export as Markdown` |
| `src/app/reader/components/annotator/AnnotationTools.tsx`      | 40-42   | 阅读时选中文字 "Copy" 按钮                           | `Copy` / `Copy text after selection`                     |
| `src/helpers/shortcuts.ts`                                     | 106-108 | "Copy Selection" 快捷键                              | `Copy Selection`                                         |
| `src/components/metadata/BookDetailView.tsx`                   | 148     | 书详情 "Export Book" 图标                            | `Export Book`                                            |
| `src/components/metadata/BookDetailModal.tsx`                  | 177     | `handleBookExport()` → `appService.exportBook(book)` | —                                                        |

- `apps/readest.koplugin/` 无用户导出入口（仅 sync / download），本任务不涉及。
- 现有 export 都是无条件可用，没有任何 feature flag / premium gate。

### 阅读视图渲染层

- 顶层：`src/app/reader/components/FoliateViewer.tsx`，`containerRef` div（class `foliate-viewer absolute h-[100%] w-[100%]`）。
- foliate-view 是个 sandboxed iframe，DOM overlay 在 iframe 外、`containerRef` 内 / 同级即可，不会被 iframe sandbox 拦。
- z-index 约定：HeaderBar / FooterBar = 10，Loading / Dialogs = 50；水印放 z-index ~5 或 ~15（要根据是否要被 header 覆盖决定）。
- 用户身份（`useAuth().user`，来自 `src/context/AuthContext.tsx`）字段：`userCode`（稳定 ID）、`userNo`（工号，iSungrow SSO 才有）、`locale`、`departments`（未来字段）、`clearance`（未来字段）。
- 没有 `@media print` 隐藏 CSS —— 截图 / 打印天然会带 watermark。
- 没有任何现存的反截图 / DRM 代码。

## Assumptions (temporary)

- 禁导出 = 对所有当前已登录用户生效（不是仅 SSO 用户，也不是按角色）。如果产品想分级，要单独说。
- 复制选中文字（在阅读体验里属于"摘抄做笔记"的核心动作）是否算导出，待确认 —— 一刀切影响 UX。
- 水印内容用 `userNo`（工号）+ 日期 比较合理；不显示姓名 / email / 手机号（个人身份信息泄露面更小）。
- 水印仅在阅读视图（`FoliateViewer`），书架 / 详情页不加。
- 不做服务端 / admin 端配置开关（MVP 全员开启）；后续可加 feature flag。

## Open Questions

仅 Blocking / Preference：

- [x] **禁导出的适用人群** → **全员禁**：本仓是 iSungrow 私有部署，无需按 provider/role 分级；MVP 写死一个 `useExportEnabled()` hook 永远返回 false（或同等量级常量），所有 7 个入口与调用层据此短路。后续真要加 admin 配置再升级。
- [x] **复制选中文字是否算导出** → **不禁**（方案 1）：保留阅读时的查词 / 摘抄 UX；`AnnotationTools.tsx` 的 Copy 按钮和 Copy Selection 快捷键保持可用。"防泄漏"目标交给水印承担可溯源职责。本次禁的 7 个入口实际是 5 个（注解导出 dialog + 菜单项 + saveFile 调用 + 书本导出按钮 + handler），复制选中相关的两个不动。
- [x] **水印内容** → **仅 userNo**（方案 1）：最克制；员工自己一眼能辨认；隐私曝光面最小（不带姓名 / 手机 / 时间）。若 `userNo` 缺失（非 SSO 用户兜底），fallback 到 `userCode` 前 8 位。
- [x] **水印样式** → **网格平铺小字**（方案 1）：整屏铺满旋转 -30° 的半透明小字，间距 ~200px，行间错开。`opacity: 0.08`，浅色主题黑字 / 深色主题白字，`font-size: 14px`。截图截哪块都带水印，无法通过裁剪规避；视觉干扰最低。实现首选 SVG `<pattern>` 或 CSS `background-image: url(data:image/svg+xml,...)`，一个 `<div>` 搞定。
- [x] **是否需要 admin 端开关** → **不做（hardcoded MVP）**：本仓 deployment = iSungrow 私有部署，MVP 阶段所有用户禁导出 + 显示水印；写死即可。后续真有"VIP 允许导出"或"admin 端下发配置"需求时再升级为 settings 字段。

## Requirements

### 禁导出

- 隐藏 / 移除以下 5 个入口的 UI：
  - `BookMenu.tsx:203` "Export Annotations" 菜单项
  - `ExportMarkdownDialog.tsx` 整个 dialog（包括 markdown / plaintext 切换）
  - `Annotator.tsx:911` `saveFile()` 调用路径（不再被 UI 触发即可，调用层也短路）
  - `BookDetailView.tsx:148` "Export Book" 图标按钮
  - `BookDetailModal.tsx:177` `handleBookExport()` handler
- 调用层短路：`appService.exportBook(book)` / `appService.saveFile()` 在 export-disabled 状态下不真正写盘 / 触发下载，直接 resolve（或 console.warn 提示），避免绕过 UI。
- **不动**：`AnnotationTools.tsx` Copy 按钮、`shortcuts.ts` Copy Selection 快捷键 —— 保留阅读时摘抄 / 查词 UX。
- 实现入口：新增 `useExportEnabled()` hook（hardcoded `return false`），所有 UI 入口的 visibility 与调用层短路都基于该 hook，未来要升级为 settings/admin 配置只改一处。

### 阅读水印

- 在 `FoliateViewer.tsx` 的 `containerRef` div 同级 / 内部加 `<WatermarkOverlay>` 组件，覆盖整个阅读区。
- 内容：`userNo`（fallback 到 `userCode.slice(0, 8)`）。未登录不渲染。
- 样式：网格平铺，旋转 -30°，间距 ~200px，错行；`opacity: 0.08`，浅色主题黑字 / 深色主题白字，`font-size: 14px`。
- 实现首选：SVG `<pattern>` data URI 设为 `background-image`，单 `<div>` 渲染，省一次 React 树重建。
- 必满足：
  - `pointer-events: none`，不挡阅读交互
  - z-index 介于 HeaderBar (10) 与 Dialogs (50) 之间，推荐 **15**（被 dialog 盖、不挡 header）
  - 不被 `@media print` 隐藏，截图必带
  - DOM 删除 / 隐藏后能在 1s 内重建（`MutationObserver` 监听 overlay 元素的 detach + 样式属性变更）
  - 用户身份变化（登出 / 切换账号）后立即重渲染显示新身份

## Acceptance Criteria

- [ ] **AC-1 UI 不可见**：上面 5 个导出入口在登录用户的 readest-app 中不可见 / 不可点（BookMenu 菜单 / ExportMarkdownDialog / BookDetailView Export Book 图标 / BookDetailModal handler 按钮）。
- [ ] **AC-2 调用层短路**：直接调用 `appService.exportBook(book)` / `appService.saveFile()` 不会真正写盘 / 触发下载（dev-tool 绕过 UI 也无效）。
- [ ] **AC-3 复制保留**：阅读时选中文字 → Copy 按钮 / `Cmd+C` / Copy Selection 快捷键 仍可用，将选中文字写入剪贴板（保证摘抄 UX）。
- [ ] **AC-4 水印渲染**：进入任意书的阅读视图，整页可见 `userNo` 网格平铺水印；翻页 / 切章 / 全屏 / 沉浸模式后水印仍在；多窗口（BooksGrid 多本并列）每个 viewer 都有自己的水印。
- [ ] **AC-5 水印不可轻易擦除**：DevTools 删除 / `display:none` / `visibility:hidden` / `opacity:0` 水印 overlay 后，能在 1s 内（实际依赖 MutationObserver 应立即）恢复。
- [ ] **AC-6 截图带水印**：浏览器原生截图 / 系统截图工具截图，水印出现在截图中（无 `@media print` 隐藏）。
- [ ] **AC-7 阅读不受阻**：水印不拦截选中、点击、翻页手势（`pointer-events: none`）。
- [ ] **AC-8 无身份不显示**：未登录 / `user === null` 情况下不渲染水印（避免显示空字符串）。
- [ ] **AC-9 主题适配**：浅色主题黑字 / 深色主题白字，切主题水印颜色随之切换。

## Definition of Done

- 单测：水印组件 mount 行为、`useExportEnabled()`（或同类）开关 hook、调用层短路。
- 集成 / 手测：覆盖上面 7 条 AC。
- lint / typecheck / build / 测试套件全过。
- 文档：在 readest-app frontend spec 里登记"禁导出 + 水印"的实现约定（避免未来加新导出入口时漏掉）。

## Out of Scope

- 真正的 DRM / 反截图 (`getDisplayMedia` 拦截 / canvas-only 渲染)：本任务做不到也不打算做，只做可溯源。
- admin 端 / 服务端的开关配置：MVP 阶段全员开启；后续可加 feature flag。
- koplugin 端：无导出入口、KOReader 原生 reader 不在本仓控制范围。
- 水印动态变化 / 防色彩模式相反色之类高级特性。
- 阅读偏好 - 水印开关让用户自己可关（这与"防泄漏"目标冲突，明确不做）。

## Technical Approach

### 禁导出

新增：

- `src/hooks/useExportEnabled.ts` — `export const useExportEnabled = () => false;`（hardcoded MVP；后续要 admin 端控制时改这里读 settings）。

改动：

- `src/app/reader/components/sidebar/BookMenu.tsx:203` — wrap 菜单项渲染于 `useExportEnabled()` 内，false 不渲染。
- `src/app/reader/components/annotator/ExportMarkdownDialog.tsx` — 整个 dialog 在 export disabled 时 early-return `null`。
- `src/app/reader/components/annotator/Annotator.tsx:911` — `saveFile()` 调用点，检查 `useExportEnabled()`；同时改 `BaseAppService.saveFile`（或新加 wrapper）使其在 disabled 时短路。
- `src/components/metadata/BookDetailView.tsx:148` — `book.downloadedAt && onExport && exportEnabled` 才渲染按钮。
- `src/components/metadata/BookDetailModal.tsx:177` — `handleBookExport()` 内 `if (!exportEnabled) return;`。
- `src/services/appService.ts`（或具体平台实现）— `exportBook()` / `saveFile()` 顶部插入 `if (!isExportEnabled()) { console.warn('Export disabled'); return; }`。注意 `useExportEnabled()` 是 React hook，调用层不在 React 树时改用 non-hook `isExportEnabled()` 常量。

### 阅读水印

新增：

- `src/app/reader/components/WatermarkOverlay.tsx`：

  ```tsx
  function WatermarkOverlay() {
    const { user } = useAuth();
    const text = user?.userNo ?? user?.userCode?.slice(0, 8);
    const overlayRef = useRef<HTMLDivElement>(null);
    // build SVG <pattern> data URI from text + theme color
    // MutationObserver: watch removal / style mutation, restore
    if (!text) return null;
    return <div ref={overlayRef} className="watermark-overlay" style={{ ... }} />;
  }
  ```

  - SVG pattern：`<svg xmlns='...'><pattern id='wm' width='200' height='100' patternUnits='userSpaceOnUse' patternTransform='rotate(-30)'><text x='10' y='50' font-size='14' fill='currentColor' fill-opacity='0.08'>{text}</text></pattern><rect width='100%' height='100%' fill='url(#wm)'/></svg>`，作为 `background-image` data URI 注入。
  - `position: absolute; inset: 0; pointer-events: none; z-index: 15;`
  - 颜色随主题切：`color: var(--text-color)`（看 readerStore 主题 token）或 hook 拉 `useThemeStore` 的 mode 判断。
  - MutationObserver 监听 overlay 自身节点 removal + style/className 变更，一旦 detach / 隐藏立即 re-mount / 还原。

改动：

- `src/app/reader/components/FoliateViewer.tsx`：在 `containerRef` 的 div 内（line 783-797 区域）末尾 mount `<WatermarkOverlay />`。多本并列时每个 viewer 各自挂自己的 overlay。

## Decision (ADR-lite)

**Context**: iSungrow 私有部署 readest-app，企业书库不应被二次分发；同时需要在内容外泄发生时能追责到具体阅读人。

**Decision**:

- **禁导出 = 全员 hardcoded**（无 admin / settings 开关，MVP 写死 `useExportEnabled() => false`）。
- **复制选中文字保留**（保 UX；防泄漏靠水印承担可溯源）。
- **水印内容 = userNo**（fallback userCode 前 8 位）；不带姓名 / 日期 / 时间。
- **水印样式 = 网格平铺**（SVG pattern + 旋转 -30° + opacity 0.08）。
- **水印反擦除 = MutationObserver**（去 DOM 删除 / 改样式即重建）。

**Consequences**:

- ✅ 实现简单，全员一致；UI / 调用层双拦截，绕过门槛高。
- ✅ 截图任意一块都带工号，溯源可行。
- ✅ 阅读 UX 几乎不受影响（仅复制可用，水印 opacity 0.08 在阅读时基本隐形）。
- ⚠️ 决心高的用户仍可通过：拍照原始屏幕（最低成本）、修改本地 JS bundle 解禁（要技术能力）等绕过 —— 本任务不防"决心 + 技术"用户，只防"日常 / 顺手"复制泄漏。
- ⚠️ "复制选中"未拦 —— 用户仍可批量复制粘贴；后续若产品想加严，下一阶段升级方案 3（剪贴板内容水印化）。
- ⚠️ 未来"VIP / 测试号允许导出"会动到 `useExportEnabled()` 的实现以及 settings 字段；当前为单点，重构面小。

## Technical Notes

- `useAuth().user` 字段（`src/types/auth.ts:12-19`）：`userCode` / `userNo` / `locale` / `departments`（未实装）/ `clearance`（未实装）。
- Z-index 现状：HeaderBar/FooterBar=10，Loading/Dialogs=50 — 水印放 15-20 之间（不被 dialog 盖，不盖 header 操作）。
- 复制选中文字的实现：DOM `select` + `Annotator.tsx:833` clipboard write — 可以拦 `copy` 事件 + 拦 selection API 双管齐下。
- `appService.exportBook` 是个跨 web/native 的方法，短路在 BaseAppService 或在 caller 处都可以。
