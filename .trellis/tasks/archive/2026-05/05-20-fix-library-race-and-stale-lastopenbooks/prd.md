# 修复 logout 清缓存后的两个遗留 bug

## Goal

修上次 logout 任务（`05-19-logout-clear-library-cache-and-return-to-login`）引入的两个 regression：(1) 登出再登录后 `/library` 书架空白 —— 本地 library.json 被清但 `settings.lastSyncedAtBooks` 没清，云端 sync 返回"自上次同步无变化"，本地永远空；(2) 残留的 `settings.lastOpenBooks` 包含旧用户/旧账号的 book id，或者用户直接 URL 访问 `/reader/<不存在id>`，触发 ReaderContent 抛 "Book not found" toast + 跳回 library。

## What I already know

### Bug 1：书架空白（真 regression）

**调用链**（来自代码 explore）：

1. 登出：`clearLocalLibraryMetadata()` 只删 `library.json` + `.bak`（`libraryService.ts`）—— **没动 `settings.lastSyncedAtBooks`**
2. 登录后 `library/page.tsx:472-493` initLibrary：
   - `loadLibraryBooks()` = `[]`（disk 空）
   - `setLibrary([])` + `setLibraryLoaded(true)`
3. `useBooksSync.ts:93-96` 检测到 `user && useSyncInited && libraryLoaded` → 触发 `pullLibrary()`
4. `useSync.ts:99` 把 `settings.lastSyncedAtBooks`（**保留下来的旧时间戳**）作为 `since` 去拉云端增量
5. 云端答 "since then 无新变化" → `syncedBooks = []`
6. `useBooksSync.ts:99` `updateLibrary` 内 `if (!syncedBooks?.length) return;` early-return —— **永远不会** `setLibrary([...books])`
7. `libraryBooks` 永远是 `[]`
8. `library/page.tsx:987-988` `libraryBooks.some(b => !b.deletedAt) === false` → `<main>` 不渲染

**Placeholder 显示 "2 本" 来源**：`LibraryHeader.tsx:86` `currentBooksCount = currentBookshelf.reduce(...)`。`currentBookshelf` 是上一个会话残留的（不是当前 library 数据）；下次 Bookshelf mount 后会被 `setCurrentBookshelf` 覆盖，但 Bookshelf 现在因为 `<main>` 不渲染所以没机会 mount —— 形成"placeholder 显示 2、书架渲染 0"的死锁。

### Bug 2：lastOpenBooks 残留 + 直接 URL 访问触发 "Book not found"

**调用链**：

1. `ReaderContent.tsx:108-114`：进入 reader 后自动把当前 bookKeys 写入 `settings.lastOpenBooks`
2. 登出时 `useUserActions.handleLogout` **没清** `settings.lastOpenBooks`（属于"阅读偏好"被保留 —— 但实际它不是偏好，是 session state）
3. 切账号 / 重置本地 library 后，残留的 id 不在当前 library
4. 两个触发点：
   - **(a)** `library/page.tsx:486` `handleOpenLastBooks` 用残留 id 自动跳 reader —— **已有过滤**（line 420 `libraryBooks.find`），找不到就 skip，本路径**安全**
   - **(b)** `ReaderContent.tsx:65` `const bookIds = ids || searchParams?.get('ids') || pathname.split('/reader/')[1]` —— URL 直接解析 id，**不过任何 library 过滤**，直接调 `initViewState`，抛 "Book not found"
5. `ReaderContent.tsx:76-87` catch 后弹 toast `_('Unable to open book')` + 跳回 library

任何用户/外部链接访问 `/reader/<旧id>` 都会触发；lastOpenBooks 残留只是众多触发源之一（用户手输地址 / 浏览器收藏旧 URL / 链接分享给同事但同事 library 没这本 等）。

## Assumptions (temporary)

- Bug 1 的真因是 sync metadata（`lastSyncedAtBooks`）跟 library 数据不一致；正确修法是登出时**也清 sync metadata**。备选：在 `updateLibrary` 不 early-return（即使 syncedBooks 空也走完空 setLibrary），但这违反 sync 增量语义。
- Bug 2 的修法分两层：(a) 登出清 `settings.lastOpenBooks`（避免自动二次触发）+ (b) ReaderContent 进入前用 library 验证 book 是否存在（防直接 URL）。
- 这两个 bug 都属于 PR1 audit 的"覆盖范围"问题 —— `lastSyncedAtBooks` 和 `lastOpenBooks` 都应该被纳入登出清理的"user-bound state"范畴。

## Open Questions

仅 Blocking / Preference：

- [x] **Bug 1 修法** → **方案 1**：登出时清 settings 内全部 `*lastSyncedAt*` 类字段，下次登录 pullLibrary 走 since=0 全量。不动 updateLibrary 的 early-return 增量语义。实现阶段需要 sub-agent 盘点 settings 中所有 sync 时间戳字段（books / notes / configs / dictionaries / fonts / textures / opds_catalogs 等）逐一清空。
- [x] **Bug 2 修法** → **方案 3：两个都做**：(a) 登出时清 `settings.lastOpenBooks = []`（跟 Bug 1 一起补 user-bound state 清理覆盖范围）；(b) `ReaderContent.tsx` mount 时等 `libraryLoaded === true` 后用 `useLibraryStore.library` 验证 URL 解析出的 book id，不在 library 时 silent `router.replace('/library')` 不调 initViewState、不弹 toast。
- [x] **toast 文案** → **方案 1：silent**：`ReaderContent` 验证 book id 不在 library 时直接 `router.replace('/library')`，不弹任何 toast。"输错地址 → 回主页"是 web app 标准行为，用户能理解。后续如有反馈再升级到 hint toast。

## Requirements

### Bug 1（书架空白）

- 登出时把 `settings` 中所有 `*lastSyncedAt*` 类字段清成 0/undefined（盘点：books / notes / configs，及任何 sync 子系统的时间戳）。
- 不改 `updateLibrary` 的 early-return 增量同步语义。

### Bug 2（残留 + invalid URL）

- 登出时把 `settings.lastOpenBooks = []`（跟 Bug 1 同一处补 user-bound state 清理覆盖范围）。
- `ReaderContent.tsx` mount 后：
  - 等 `useLibraryStore` 的 `libraryLoaded === true`（避免 library 还没 hydrate 时误判）
  - URL 解析出的每个 book id 用 `useLibraryStore.library` 做存在性校验
  - 任意 id 不在 library 内：不调 `initViewState`，silent `router.replace('/library')`，不弹任何 toast
  - 所有 id 都在 library 内：走原有 `initViewState` 流程
- 同账号正常从 library 点书的流程完全不变。
- 现有 `Annotator.tsx` 等 error-loading 路径保留（真 IO 失败仍可弹 "Unable to open book" toast），只去掉 "id 不在 library" 这一种触发场景。

## Acceptance Criteria

- [ ] **AC-1 完整登出再登录流程**：用户 A 登录 → 看到 2 本书 → 登出 → 重新登录 A → library 页正确显示 2 本书（不再卡空白）。
- [ ] **AC-2 sync 时间戳已清**：登出后 settings 中所有 `*lastSyncedAt*` 字段为 0/undefined。
- [ ] **AC-3 lastOpenBooks 已清**：登出后 `settings.lastOpenBooks === []`。
- [ ] **AC-4 直接 URL 不存在 → silent redirect**：登出再登录 A → 浏览器直接访问 `/reader/<已不存在 hash>` → 不弹 toast，路由跳到 `/library`，console 无 error。
- [ ] **AC-5 happy path 不变**：正常从 library 点开一本书 → reader 正常打开，水印渲染。
- [ ] **AC-6 单测覆盖**：
  - `handleLogout` 调用后，settings 中 `*lastSyncedAt*` + `lastOpenBooks` 全清空
  - `ReaderContent` mount 时 URL id 不在 library 内 → 调 `router.replace('/library')`，未调 `initViewState`
  - `ReaderContent` mount 时 URL id 在 library 内 → 调 `initViewState`（不 redirect）

## Definition of Done

- 单测覆盖 AC-6 两条。
- 手测覆盖 AC-1~5。
- lint / typecheck / 测试套件全过。
- 不引入 backwards-compatibility 残留代码。

## Out of Scope

- 真实做云端 lastSyncedAt 与 library snapshot 的一致性校验（更大改造）。
- 改 sync 协议把 lastSyncedAt 纳入 server-side per-user 状态。
- 把 settings 分级（device-local vs user-bound）—— 后续如果做多用户本地共存时再做。
- 直接 URL 访问不存在书的"友好引导页"UI（不弹 toast 直接跳回足够）。

## Technical Approach

### Bug 1 + Bug 2 (a)：扩展 `handleLogout` 清理覆盖范围

在 `apps/readest-app/src/hooks/useUserActions.ts` 的 `handleLogout` 内，原本的"清 4 个 custom-asset settings 字段"那段后面追加：

```ts
const { ...settings } = useSettingsStore.getState().settings;
const cleared = {
  ...settings,
  // ... 上次任务已加的 customFonts/customTextures/customDictionaries/opdsCatalogs 清空
  lastOpenBooks: [],
  lastSyncedAtBooks: 0,
  lastSyncedAtNotes: 0,
  lastSyncedAtConfigs: 0,
  // ... 实现阶段 sub-agent 扫一遍 SystemSettings 接口里所有 lastSyncedAt* 字段补上
};
setSettings(cleared);
```

**关键**：sub-agent 实现前必须先 `grep "lastSyncedAt"` 把所有相关字段列全（books / notes / configs 至少；可能还有 dictionaries / fonts / textures / opds_catalogs 等 sync 子系统的时间戳）。漏一个就等于半修。

### Bug 2 (b)：`ReaderContent` URL id 校验

在 `apps/readest-app/src/app/reader/components/ReaderContent.tsx` 当前的 mount-once useEffect (line 60-93) 改造：

```tsx
useEffect(() => {
  if (isInitiating.current) return;

  const pathname = window.location.pathname;
  const bookIds = ids || searchParams?.get('ids') || pathname.split('/reader/')[1] || '';
  const initialIds = bookIds.split(BOOK_IDS_SEPARATOR).filter(Boolean);

  // NEW: wait for library, then validate every id exists; if any missing, silent redirect
  const { libraryLoaded, library } = useLibraryStore.getState();
  if (!libraryLoaded) {
    // Try again on next render after libraryLoaded flips; subscribe inline
    const unsub = useLibraryStore.subscribe((state, prev) => {
      if (state.libraryLoaded && !prev.libraryLoaded) {
        unsub();
        validateAndInit(initialIds);
      }
    });
    return () => unsub();
  }
  validateAndInit(initialIds);

  function validateAndInit(ids: string[]) {
    const hashIndex = useLibraryStore.getState().hashIndex;
    const allValid = ids.every((id) => hashIndex.has(id));
    if (!allValid) {
      router.replace('/library');
      return;
    }
    isInitiating.current = true;
    // ... existing initialBookKeys + initViewState forEach
  }
  // eslint-disable-next-line react-hooks/exhaustive-deps
}, []);
```

实现细节由 sub-agent 决定（subscribe 模式 vs 用一个 useEffect 加 deps 模式都可以），核心契约：**library 没 hydrate 前不下结论；id 不在 library 直接 router.replace；不调 initViewState；不弹 toast**。

## Decision (ADR-lite)

**Context**: 上次 logout 任务（`05-19-logout-clear-library-cache-and-return-to-login`）的 PR1 audit 把 settings 视作"阅读偏好被保留"，但**漏了** settings 里两类实际是 user-bound session state 的字段：(1) `*lastSyncedAt*` 时间戳 → 造成"云端 sync 拿不到增量、本地永远空"的死锁；(2) `lastOpenBooks` 历史 → 残留 id 触发自动错误打开。

**Decision**:

- **Bug 1**：登出时把 settings 内所有 `*lastSyncedAt*` 字段清成 0/undefined（方案 1）
- **Bug 2 (a)**：同步清 `settings.lastOpenBooks = []`
- **Bug 2 (b)**：`ReaderContent` mount 前用 `useLibraryStore.hashIndex` 验证 URL 解析出的 book id，无效直接 silent redirect `/library`

**Consequences**:

- ✅ 修掉上次任务 audit 的"settings 字段覆盖范围"漏洞，user-bound state 清理终于完整
- ✅ 登出再登录场景下 library 不再空白
- ✅ 任意 invalid /reader/ URL（残留 / 收藏 / 分享 / 输错）都被礼貌带回 library
- ⚠️ "保留阅读偏好"的语义需要更精确：真正的 preference（font / view / theme）保留，session state（sync 时间戳 / 上次打开的书）登出清。这条原则可考虑沉淀到 spec（视实现复杂度决定是否走 update-spec）
- ⚠️ Sub-agent 实现 Bug 1 时必须做一次 `*lastSyncedAt*` 字段完整盘点，漏一个 sync 子系统就是半修

## Technical Notes

- 关键文件：
  - `apps/readest-app/src/hooks/useUserActions.ts`（handleLogout）
  - `apps/readest-app/src/services/libraryService.ts`（已有 `clearLocalLibraryMetadata`）
  - `apps/readest-app/src/services/sync/*`（lastSyncedAt 字段定义）
  - `apps/readest-app/src/app/library/hooks/useBooksSync.ts:99`（updateLibrary early-return）
  - `apps/readest-app/src/app/reader/components/ReaderContent.tsx:65-91`（URL 解析 + initViewState 错误处理）
  - `apps/readest-app/src/store/settingsStore.ts`（lastSyncedAt\* 字段）
- 需要核实 settings 中所有 `*lastSyncedAt*` 字段（books 之外可能还有 notes / configs / dictionaries / fonts / textures / opds_catalogs 等）。
