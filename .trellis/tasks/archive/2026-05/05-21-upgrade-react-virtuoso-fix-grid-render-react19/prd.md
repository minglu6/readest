# 升级 react-virtuoso 4.17.0 → 4.18.7 修 grid 渲染 bug

## Goal

上次诊断任务（`05-21-fix-bookshelf-grid-not-rendering-after-sync`）定位：Bookshelf 上游 sortedBookshelfItems.length=2、VirtuosoGrid 收到 totalCount=2，但 `[data-testid="virtuoso-item-list"]` childCount=0 height=0。嫌疑 react-virtuoso 4.17.0 跟 React 19.2.5 + Next 16 Turbopack 兼容性。npm `react-virtuoso@latest = 4.18.7`，peerDeps 显式支持 React 19。本任务升级到 4.18.7 + 浏览器实测 grid 是否恢复渲染。

## What I already know

- 当前版本：`apps/readest-app/package.json` `"react-virtuoso": "^4.17.0"`
- npm latest：`4.18.7`（peer deps: react/react-dom >=16 || ... || >=19）
- monorepo 用 pnpm workspaces
- 上次诊断浏览器实测：固定 `libraryBooksLen:2, sortedBookshelfItemsLen:2, hasItems:true`，但 grid 渲染 0 items
- 尝试过 React 19 prop-ref 写法 / 移除 OverlayScrollbars 集成 / 重启 dev server —— 都不修
- dev server task id `bnfrpkajl`，跑在 8081

## Requirements

1. 把 `apps/readest-app/package.json` 的 `"react-virtuoso": "^4.17.0"` 改为 `"^4.18.7"`，跑 `pnpm install` 让 lockfile 更新
2. 重启 dev server（task id `bnfrpkajl`，TaskStop 后再启）
3. 主 session 浏览器实测：navigate localhost:8081/library → JS check `[data-testid=virtuoso-item-list]` childCount > 0
4. 如果 4.18.7 也不修 grid → fallback：尝试 `4.18.0` / `4.18.6` 等中间版本（changelog 显示哪个版本加 React 19 fix）
5. 如果所有 4.18.x 都不修 → 撤销升级，task 失败报告

## Acceptance Criteria

- [ ] AC-1 lockfile 更新到 react-virtuoso 4.18.7
- [ ] AC-2 浏览器实测：library 页 grid 渲染至少 1 个 book card（>0 imgs）
- [ ] AC-3 实测：sync 按钮点击仍工作（GET /api/sync 200）
- [ ] AC-4 lint / typecheck / test 全过
- [ ] AC-5 dev server 启动无 React/virtuoso runtime warning

## Definition of Done

- AC 全过
- 主 session 浏览器实测确认 grid 渲染
- 截屏证据（如果 chrome 工具支持）或 DOM 状态 JSON 写进 commit message

## Out of Scope

- VirtuosoGrid 完全替换（先看升级能否修；不能再起单独 task）
- React 19 / Next 16 升级
- 其他依赖升级

## Technical Notes

- changelog: https://github.com/petyosi/react-virtuoso/releases —— 找 4.18.x 中是不是有 React 19 相关 fix
- 改动文件：仅 `package.json` + `pnpm-lock.yaml`（自动）
- 如果升级 trigger 类型 breaking change，可能要小改 `BookshelfGridList` / `BookshelfLinearList` 的 ref / props 形态
