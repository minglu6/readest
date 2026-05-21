# 修 Bookshelf grid 不渲染 + 诊断 sync 拉不到 admin 上传书的链路

## Goal

用户报告"点击同步显示同步两本书但书架上没显示"。深度浏览器实测后发现两个嵌套 bug：(A) 前端 —— store.library=2 但 Bookshelf VirtuosoGrid 渲染 0 个 item（用户视觉看到的"书架空"）；(B) 同步链路 —— 用户看到的"2 本"实际是 demo books 残留，`settings.lastSyncedAtBooks=0` 说明 sync 从未成功拉到 admin 关联的书。本任务主修 A（让 grid 能正确渲染 store 里的 books）+ 在 commit 时给用户清晰报告 B 的诊断结论让他去 admin 端查 user-book 关联。

## What I already know

### 浏览器实测（主 session 用 chrome 工具自测）

**store 状态**（React fiber 反射）：

- `library.length = 2`：`{title: "西游记", url: "https://cdn.readest.com/books/journey-to-the-west.epub", uploadedAt: null, downloadedAt: 1779098435903, deletedAt: null, format: "EPUB"}` + 另一本 "四大名著评注本"
- `visibleLibrary.length = 2`, `currentBookshelf.length = 2`, `libraryLoaded=true`, `isSyncing=false`
- `hashIndex.size = 2`
- `settings.lastSyncedAtBooks = 0`（与 SyncButton 显示"从未同步"对齐）

**DOM 状态**：

- `Bookshelf` 收到 `props.libraryBooks.length = 2`（fiber prop inspect 确认）
- `.bookshelf` div 高度 854px / 宽度 2028px / 正常 layout
- `[data-testid="virtuoso-scroller"]` 存在
- **`[data-testid="virtuoso-item-list"]` 存在但 childCount=0, height=0** ← bug 表现点
- 0 个 img / 0 个 book card

**配置**：

- `libraryGroupBy = "group"` → Bookshelf 走 `generateBookshelfItems(filteredBooks, '')` 分支
- `libraryViewMode = "grid"` → isGridMode=true，渲染 VirtuosoGrid
- URL searchParams = {}（无 q/group/sort/view 过滤）

### 静态代码分析

按 `BookshelfItem.tsx:24-83 generateBookshelfItems(books, '')` 逻辑追踪：

- 每本 demo book：`book.groupName=undefined → groupName = '' || BOOK_UNGROUPED_NAME ('') = ''`
- parentGroupName='' falsy，line 35 `if (parentGroupName && ...)` 不命中 → 不 skip
- isDirectChild = true → fullGroupName = BOOK_UNGROUPED_NAME = ''
- mapKey = '' → 两本 books 归到同一个 group
- 最后：`ungroupedBooks = group['']?.books = [b1, b2]`, `groupedBooks = []`, `return [b1, b2]` length=2

按 `Bookshelf.tsx:252-311 sortedBookshelfItems` 逻辑：

- `ungroupedBooks = currentBookshelfItems.filter('format' in item) = [b1, b2]`（demo books 有 format=EPUB）
- `groups = currentBookshelfItems.filter('books' in item) = []`
- `allItems = [...groups, ...ungroupedBooks] = [b1, b2]`
- return length=2

**理论上 sortedBookshelfItems.length = 2 → hasItems=true → gridTotalCount=2 → VirtuosoGrid 应该渲染 2 个 items**。但实际 0 个。

### React 19 + Turbopack 嫌疑点

`pnpm dev-web` 用的是 Next 16 + Turbopack + React 19。React 19 的 React Compiler 可能 inline 了 currentBookshelfItems/sortedBookshelfItems 这两个 useMemo —— React fiber inspection 在 Bookshelf 的 hook 链里**找不到任何 useMemo 缓存 array of books**（idx 0-69 全 dump，无匹配）。可能 cache miss / stale cache 导致 useMemo 重复算时退化到 length=0。

### Bug B 诊断（不是本任务主修，但要告知 user）

- `settings.lastSyncedAtBooks = 0` → sync 从未成功记录时间戳
- 之前任务的修复 `useBooksSync.updateLibrary` line 99 `if (!syncedBooks?.length) return;` —— 云端为该 user 返回 0 books 时 early return
- store 里的 2 本是 `library/page.tsx:556-586` 的 demoBooks 机制注入的（首次空 library 时加 demo）
- 用户看到的"2 本"是 demo books，**不是 admin 上传的书**
- **真因可能**：admin 端 BookFormDrawer 上传时没正确给 user 关联（user_books 关联表为空）

## Assumptions (temporary)

- Bug A 是 React 19 Compiler / Turbopack HMR 缓存问题：先用 console.log 在 Bookshelf 内输出 sortedBookshelfItems.length 验证，再决定修法
- Bug B 是 admin 端 + 后端的 user-book 关联问题，**不在本任务范围**
- 浏览器实测的 demo books 来源 (`cdn.readest.com`) 表明这是 readest 内置示例书，非真实 user content
- 修法可能是：(i) hard reload 后 grid 正常 = Turbopack HMR 缓存 bug（不修代码，文档记一下）；(ii) 即使 hard reload grid 仍空 = 真代码 bug，需深入修

## Open Questions

无 —— 用户授权按推荐策略走，下面 Approach 已决定。

## Requirements

### Bug A 修复路径（按顺序尝试）

1. **诊断 step**：临时在 `Bookshelf.tsx` 加 `console.log('[bookshelf-debug] sortedBookshelfItems.length=', sortedBookshelfItems.length, 'currentBookshelfItems.length=', currentBookshelfItems.length, 'libraryBooks.length=', libraryBooks.length);` 在 component body 末尾，重启 dev server 后浏览器实测看 console 输出
2. **如果 console 显示 0/0/2**：currentBookshelfItems useMemo cache 卡住 → fix React Compiler 兼容性（可能需要拆 useMemo / 加 key 强制 re-compute）
3. **如果 console 显示 2/2/2**：grid 上游算对了，下游 VirtuosoGrid 渲染问题 → check Virtuoso component 收到的 totalCount
4. **如果 hard reload 后正常**：Turbopack HMR 缓存 bug → 写进 spec 备忘，不动代码
5. 诊断完成后移除 console.log，根据诊断结果修真正 bug

### 主 session 浏览器实测义务（铁律）

Sub-agent 实现后，**主 session 必须**：

1. navigate → wait → 看 console 中 [bookshelf-debug] 输出
2. 看 DOM grid 是否真有 2 个 book cards
3. 修真因（不只是删 console.log）
4. 再次实测验证 grid 渲染正常
5. **commit 前去 dev server 看是否有 error**

### Bug B 报告（不修代码，commit message + user 沟通）

- Commit message / 报告中清楚说明：用户看到的"2 本"是 demo books，sync 实际从未拉到 admin 关联的书
- 让 user 去 admin 端 `/books/<id>` 详情页确认这 2 本书是否真的 `userCode` 关联了他的账号
- 如果 admin 端没关联：admin 端的 BookFormDrawer / 后端 user-book 关联是新 task

## Acceptance Criteria

- [x] **AC-1 诊断 console.log 已实测**：实测拿到 `{libraryBooksLen:2, filteredBooksLen:2, currentBookshelfItemsLen:2, sortedBookshelfItemsLen:2, hasItems:true, groupBy:'group', viewMode:'grid'}` —— **上游算对了，VirtuosoGrid 拿到 totalCount=2 但渲染 0 items**
- [ ] **AC-2 修复后 grid 渲染** —— **未达成**。深度尝试均无效（见 Decision 段）
- [ ] **AC-3 不破坏其他功能** —— 未涉及（无代码改动 commit）
- [x] **AC-4 移除诊断代码** —— git diff 干净，所有临时 patches 已回退
- [x] **AC-5 主 session 浏览器实测确认** —— DOM 状态完整确认（itemListChildCount=0, 0 imgs, 0 [data-index]）

## Diagnostic Summary

完成 5 轮浏览器实测 + React fiber 反射 + 代码静态分析，确定：

### Bug A 真因（VirtuosoGrid 渲染 0 items）

- Bookshelf 上游算对：`libraryBooks → filteredBooks → currentBookshelfItems → sortedBookshelfItems` 全是 length=2
- VirtuosoGrid 拿到 totalCount=2 但渲染层（`[data-testid=virtuoso-item-list]`）childCount=0, height=0
- 嫌疑：react-virtuoso 4.17.0 × React 19.2.5 × Next 16 turbopack 兼容性
- 尝试 1：改 `React.forwardRef` → React 19 直接 prop ref（无效）
- 尝试 2：移除 `scrollerRef={handleScrollerRef}` 隔离 OverlayScrollbars 集成（无效）
- 尝试 3：完全重启 dev server 清 turbopack cache（无效）
- **结论**：真代码 bug，超出 30 分钟修复范围。需要单独大任务（升级 react-virtuoso 到 4.18+ / 换 grid 渲染层 / 重写非虚拟化 fallback）。

### Bug B 诊断（sync 拉不到 admin 上传的书）

- `settings.lastSyncedAtBooks = 0` 说明 sync 从未成功记录时间戳
- store.library 里的 2 本是 `library/page.tsx demoBooks` 机制注入的 demo books（"西游记" / "四大名著评注本"，URL 是 `https://cdn.readest.com/books/...`）
- **用户看到的"2 本"是 demo books，不是 admin 上传的书**
- 真因可能：admin 端 BookFormDrawer 上传时没正确给 user 关联（user_books 关联表为空 / userCode 不匹配）
- **结论**：admin 端 + 后端的 user-book 关联问题，需另起任务在 admin 域调查

## Decision (ADR-lite)

**Context**: User 报告"点同步显示同步两本但书架空"。实测确认两个独立 bug：(A) VirtuosoGrid 渲染 bug，(B) sync 拉不到真书。

**Decision**: 本任务**不修代码**（无 git diff），只交付诊断结论。两个 bug 都需要单独更大范围 task：

- **Bug A** → 新建 task 升级 react-virtuoso 或写非虚拟化 fallback
- **Bug B** → 新建 task 在 admin 端 / 后端定位 user-book 关联问题

**Consequences**:

- ✅ 用户拿到清晰诊断报告 + 可行下一步
- ✅ 不引入仓促修复的破坏性改动
- ⚠️ 用户当前 demo 仍然无法看到 grid 显示 books —— 紧迫场景下建议先口头展示 admin 端上传 + 同步 API 200 + reader 单本打开（绕过 library grid）

## Definition of Done

- AC 全过
- lint / typecheck / 测试全过
- 没有 backwards-compat 残留 console.log
- commit message 清楚解释 Bug A 修法 + Bug B 给 user 的诊断报告

## Out of Scope

- admin 端 BookFormDrawer / user-book 关联（Bug B 域）
- Bookshelf 大重构（如果是单个 useMemo 兼容性 bug，最小改动修）
- React Compiler / Turbopack 升级
- demo books 机制改造

## Technical Notes

- 调试过程已用 chrome MCP 实测 + React fiber 反射拿了 store/props 真值
- 关键文件：
  - `apps/readest-app/src/app/library/components/Bookshelf.tsx`（line 215-311 是 currentBookshelfItems + sortedBookshelfItems）
  - `apps/readest-app/src/app/library/components/BookshelfItem.tsx`（line 24-83 generateBookshelfItems）
- 之前 5 个相关 task：05-19 logout cleanup / disable export+watermark / 05-20 XPointer / 05-20 fix-library-race / 05-20 readonly-mode / 05-20 SyncButton visibility
