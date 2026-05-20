# 用户端 readest-app 改造为"只读 + 选择性下载"模式

## Goal

在 iSungrow 私有部署里，书库由 admin 集中上传管理；用户端只能从云端拉取自己被授权的书。改造 4 件事：(1) 把同步按钮从设置菜单深处挪到 library 书架页直接可见的 toolbar；(2) 每本书显式提供"下载"按钮，未下载时只显示封面 + 元数据卡片，用户点了才拉 epub/pdf 二进制；(3) 屏蔽用户端所有"上传到云端 / 把书加进库"的入口；(4) 同步策略调整为登录时 + 定时拉云端 books 元数据 + 封面，不自动下载二进制。

## What I already know

### 现状代码（来自代码 explore）

**1. 同步按钮**

- 当前在 `SettingsMenu.tsx:262-265 handleSyncLibrary` → `onPullLibrary(true, true)`，藏在右上角"设置菜单" → "Synced X ago"/"Never synced" 行。
- LibraryHeader 在 line 53 拿到 `currentBookshelf` 但 toolbar 本身没专门的 sync 按钮。

**2. 下载按钮（已存在！）**

- `BookItem.tsx:161-185` 已经实现：
  - `!book.uploadedAt` → 显示上传云图标，点击触发 `handleBookUpload`
  - `book.uploadedAt && !book.downloadedAt` → 显示 `LiaCloudDownloadAltSolid`，点击触发 `handleBookDownload({queued: true})`
- `library/page.tsx:692-730` 的 `handleBookDownload` 实现 queued / immediate 下载逻辑
- 二进制 ONLY 在用户点这个按钮 或 点击 book card 时下载，sync 流程不自动拉二进制

**3. 点击书卡的行为（可能需要改）**

- `BookshelfItem.tsx:158-173 handleBookClick → makeBookAvailable`
- 若 book 已 uploaded 但未 downloaded：inline 调 `handleBookDownload(book, {queued: false})` 先下载再 navigate（**隐式下载**）
- 若已 downloaded：sync 标 timestamp 后 navigate
- **决策点**：这种"点击 = 先下载再打开"算"选择性"吗？还是必须用户主动点云图标后才能打开？

**4. 上传 / 导入入口（8 个 vector）**
| File:Line | UI | 调用 |
|---|---|---|
| `LibraryHeader.tsx:154` | "Import Books" 下拉按钮 | 触发 ImportMenu |
| `ImportMenu.tsx:46` | "From Local File" 子菜单 | onImportBooksFromFiles |
| `ImportMenu.tsx:51` | "From Directory" 子菜单 | onImportBooksFromDirectory |
| `ImportMenu.tsx:58` | "Online Library" / "OPDS Catalogs" | onOpenCatalogManager |
| `LibraryEmptyState.tsx:40` | "Import Books" empty state 按钮 | onImport |
| `Bookshelf.tsx:528` | grid 上的"+"导入 tile | handleImportBooks |
| `useDragDropImport.ts:82-98` | 拖拽进窗口 | handleDrop → emit import-book-files |
| `library/page.tsx:481-503` | Tauri "open with" deep-link | parseOpenWithFiles → processOpenWithFiles |
| `BookshelfItem.tsx:249` | 书右键 "Upload Book" | handleBookUpload |
| `library/hooks/useBooksSync.ts:85` | 代码层 pushLibrary | syncBooks 'push' |
| `library/page.tsx:636` | 导入完成后 auto pushLibrary | pushLibrary() |
| `library/page.tsx:602,387` | `settings.autoUpload` 标志 | 决定 import 后是否 push |

**5. 定时同步现状**

- 无定时；`useBooksSync` 的 useEffect (line 93-96) 只在 mount + `user / useSyncInited / libraryLoaded` 三者就绪时 pullLibrary 一次。
- 无 visibilitychange / focus event listener。

**6. 现有 feature flag 模式**

- 前几个任务建立了 `useExportEnabled()` + `isExportEnabled()` pair，hardcoded `false`。新建 `useImportEnabled()` / `isImportEnabled()` 应该复用同样模式。

### 跟用户原话对照

> "提供一个下载按钮" → **已有**（`LiaCloudDownloadAltSolid`），可能用户没看见；要不要让它更明显
> "屏蔽上传到云端" → 涉及 8+ 个 vector 全藏
> "登录时或者定时拉云端最新数据" → 现在只有登录时一次；定时是新增
> "选择性下载，不是强制下载" → sync 已经不自动拉二进制；但点击书卡仍会 inline 下载，需要决策

## Assumptions (temporary)

- 同步按钮直接放 LibraryHeader toolbar 里搜索框旁边（最显眼），用 `MdSync` 图标 + "Synced X ago" tooltip。
- 屏蔽上传相关 UI 走 `useImportEnabled() => false` hook，对齐 useExportEnabled 模式；调用层（importBook / pushLibrary / queueUpload）也短路防直接 API 调用。
- 定时同步：用户切回 tab（visibilitychange / focus）时触发 + 兜底每 N 分钟，N 默认 10 分钟。
- 点击未下载书时 inline 下载的现状保留（用户 UX 不太可能希望"点了书还要再点一次下载"），核心"选择性"通过 sync 不自动拉所有书来体现。
- OPDS 入口也屏蔽（属于"添加书到 library"，跟"只允许 admin 推书"原则一致）。
- Tauri "open-with" 的 deep-link 自动导入也屏蔽（系统级文件关联打开 readest 触发导入；私有部署场景不需要）。

## Open Questions

仅 Blocking / Preference：

- [x] **(Q1) 上传/导入屏蔽范围** → **方案 1：全屏蔽**：8 个 UI vector + Tauri "open-with" deep-link + OPDS catalog 全部隐藏 + 调用层短路。一刀切贯彻"企业管控书库"语义；未来要给个人书架时再设计差异化。
- [ ] **(Q2) 点击书卡未下载时的行为**：保留现状（inline 自动下载再 navigate，最快） / 弹确认 dialog "本书未下载，是否下载并打开？" / 必须先点云图标下载完才能进 reader（最严，UX 多一步）？
- [x] **(Q2) 点击书卡未下载时的行为** → **方案 1：保留现状**（inline 自动下载 + navigate）。"选择性"已通过 sync 不自动拉二进制体现；点书 = 主动选择要读，自动下载是合理 UX。
- [x] **(Q3) 同步按钮在 toolbar 的位置** → **替换 import-books 按钮位置**：原 `LibraryHeader.tsx:154` "Import Books" 下拉按钮位置被屏蔽后空出，sync 按钮占这里（最显眼、跟用户原有肌肉记忆最近）。`MdSync` 图标 + tooltip 显示 "Synced X ago" / "Never synced"；syncing 时图标 spin；点击触发 `pullLibrary(true, true)`。
- [x] **(Q4) 定时同步策略** → **visibility/focus + setInterval 兜底**：(a) `document.addEventListener('visibilitychange')` 检测切回 tab → 触发同步；(b) `setInterval` 每 10 分钟兜底（防 long-running tab 一直 visible 拿不到新数据）。两者共用 debounce（避免 visibility + interval 在同一秒触发两次）。

## Requirements

### 同步按钮（toolbar 化）

- 在 `LibraryHeader.tsx` 原 "Import Books" 按钮位置（被屏蔽后空出）放置 `MdSync` 图标按钮，点击触发 `pullLibrary(true, true)`。
- 显示 last-synced 时间作 tooltip（"Synced X ago" / "Never synced"），syncing 时图标 spin（`animate-reverse-spin` 复用现有 class）。
- SettingsMenu 里原"Synced X ago"行**保留**（冗余但不冲突，移动端 / 老用户肌肉记忆兜底）。

### 下载按钮（保留现状 + 显式化）

- 现有 `BookItem.tsx:161-185` 的 `LiaCloudDownloadAltSolid` 云下载图标已实现；本任务不动逻辑，但可调整为始终可见（不依赖 hover）。
- 未下载书的封面视觉提示：灰度滤镜 + 角标"未下载" / "Not Downloaded"，让用户一眼区分。
- 点击书卡保留 inline 自动下载 + navigate 行为（不动 `BookshelfItem.handleBookClick`）。

### 屏蔽上传（全屏蔽）

- 新增 `apps/readest-app/src/helpers/import.ts` `isImportEnabled(): boolean => false` + `apps/readest-app/src/hooks/useImportEnabled.ts` thin hook wrapper（**复用** `useExportEnabled` / `isExportEnabled` 双入口模式）。
- UI 层全部 wrap（隐藏不渲染，不灰显）：
  1. `LibraryHeader.tsx:154` "Import Books" 下拉按钮（让位给 sync 按钮）
  2. `ImportMenu.tsx` 三个子菜单（"From Local File" / "From Directory" / "Online Library/OPDS"）—— 整个 menu 不挂
  3. `LibraryEmptyState.tsx:40` "Import Books" 按钮
  4. `Bookshelf.tsx:528` grid "+"导入 tile
  5. `useDragDropImport.ts:82-98` 拖拽监听器在禁用时不注册
  6. `library/page.tsx:481-503` Tauri open-with deep-link auto-import 路径短路
  7. `BookshelfItem.tsx:249` 书右键 "Upload Book" 菜单项
  8. OPDS Dialog 入口（同 #1.iii）
- 调用层短路（防 dev-tool 绕过 UI）：
  - `appService.importBook` —— top-level 短路（return early with console.warn）
  - `pushLibrary` in `useBooksSync` —— 同上
  - `queueUpload` in transfer manager —— 同上
- `settings.autoUpload` 标志逻辑不动（用户配的偏好；禁用 import 时它本来就不可达）。

### 定时同步

- 新增 hook `apps/readest-app/src/app/library/hooks/useScheduledSync.ts`：
  - 接收 `pullLibrary` 引用
  - 注册 `document.addEventListener('visibilitychange')`：visible 时触发同步
  - 注册 `setInterval` 每 10 分钟触发一次
  - debounce 60s（避免短期内两次触发，如 visibility + interval 几乎同时）
  - cleanup：return 函数移除 listener + clearInterval
- 在 `library/page.tsx` 内挂载该 hook，触发函数引用 `useBooksSync().pullLibrary`。

## Acceptance Criteria

- [ ] **AC-1 sync 按钮可见**：library 页 toolbar 在原 import-books 位置有 `MdSync` 图标按钮；hover 显示 "Synced X ago"；点击触发同步并 spin。
- [ ] **AC-2 上传 UI 全隐**：8 个 vector 在登录用户的 readest-app 中不可见 / 不可点（含 Tauri open-with deep-link 自动导入路径短路）。
- [ ] **AC-3 调用层短路**：`appService.importBook` / `pushLibrary` / `queueUpload` 在禁用时不写盘 / 不发请求，仅 console.warn。
- [ ] **AC-4 未下载卡片视觉提示**：`book.uploadedAt && !book.downloadedAt` 的书卡显示灰度封面 + "未下载"角标 + 可点的云下载图标。
- [ ] **AC-5 点击未下载书 = inline 下载 + 进 reader**（保留现状，AC 仅断言不退化）。
- [ ] **AC-6 visibility 触发同步**：浏览器 tab visible 时（含切回 tab）触发 pullLibrary（mocked clock 测）。
- [ ] **AC-7 setInterval 触发同步**：mock 时钟 10 分钟后自动调 pullLibrary（mocked clock 测）。
- [ ] **AC-8 debounce 生效**：60s 内两次 visibility/interval 触发只调用一次 pullLibrary。
- [ ] **AC-9 happy path**：sync 完成后 library 反映 admin 端新加的书（基础链路已在上次任务验证）。
- [ ] **AC-10 单测覆盖**：useImportEnabled 返回 false + isImportEnabled 短路 + 5 个 UI gate（render 测 + element absent 断言）+ useScheduledSync 三种触发路径 + appService.importBook 短路。

## Definition of Done

- 单测覆盖 AC-8 各条。
- 手测 AC-1~7。
- lint / typecheck / 测试套件全过。
- 不引入 backwards-compatibility 残留代码。

## Out of Scope

- admin 端的 readonly 控制（这是用户端配置，不是 admin 改 schema）。
- 服务端 / API 层的 readonly 强制（前端禁掉的同时后端不变；admin 仍能调任何 API）。
- 多账号 / 角色权限（"VIP 用户允许上传"等差异化）。
- 友好的"未下载"占位画 / skeleton（保持简单灰度封面即可）。

## Technical Approach

### 1. 基础设施（复用 export 模式）

新增：

- `apps/readest-app/src/helpers/import.ts`：`export const isImportEnabled = (): boolean => false;`
- `apps/readest-app/src/hooks/useImportEnabled.ts`：`export const useImportEnabled = (): boolean => isImportEnabled();`

JSDoc 说明：MVP hardcoded false；未来要 admin 配置时改这两个文件的实现，对齐 `useExportEnabled` / `isExportEnabled` 模式（参考 `.trellis/spec/readest-app/frontend/hook-guidelines.md` 的 "Cross-boundary feature gate" pattern）。

### 2. UI 屏蔽（5+ 个改动点）

- `LibraryHeader.tsx` ~line 154：`useImportEnabled()` 返回 false 时移除 "Import Books" 下拉按钮，**替换为新建的 `<SyncButton>` 组件**。
- `LibraryEmptyState.tsx:40` + `Bookshelf.tsx:528`：`useImportEnabled()` gate，hidden when false。
- `ImportMenu.tsx`：可选——若 LibraryHeader 已不挂这个 menu，删除 menu 渲染入口即可（menu 本体留作 dead code 可在后续清理）。
- `useDragDropImport.ts`：监听器注册前 `if (!isImportEnabled()) return;`，禁用时不挂。
- `library/page.tsx:481-503` `handleOpenWithBooks` / `processOpenWithFiles`：函数顶部 `if (!isImportEnabled()) return false;` 短路。
- `BookshelfItem.tsx:249` "Upload Book" 右键菜单项：`useImportEnabled()` gate。

### 3. 调用层短路

- `apps/readest-app/src/services/appService.ts` `BaseAppService.importBook`：顶部 `if (!isImportEnabled()) { console.warn('[import] disabled — importBook ignored'); return null; }`（参考 `exportBook` 的短路模式）。
- `apps/readest-app/src/app/library/hooks/useBooksSync.ts:85` `pushLibrary`：顶部短路。
- `transferManager.queueUpload`：顶部短路。

### 4. SyncButton 组件

新建 `apps/readest-app/src/app/library/components/SyncButton.tsx`：

```tsx
export function SyncButton({ onPullLibrary }: { onPullLibrary: (full?: boolean, verbose?: boolean) => void }) {
  const { isSyncing } = useLibraryStore();
  const { settings } = useSettingsStore();
  const lastSyncedAt = settings.lastSyncedAtBooks;
  const tooltip = lastSyncedAt ? `Synced ${dayjs(lastSyncedAt).fromNow()}` : 'Never synced';
  return (
    <button title={tooltip} onClick={() => onPullLibrary(true, true)} ...>
      <MdSync className={isSyncing ? 'animate-reverse-spin' : ''} />
    </button>
  );
}
```

- 视觉风格匹配现有 toolbar 按钮（参考同级 LibraryHeader 内其他按钮）
- i18n key：`Synced {{time}}` / `Never synced` 已存在（SettingsMenu 在用），复用

### 5. 未下载卡片视觉提示

`BookshelfItem.tsx` 或 `BookItem.tsx` 内：

- 当 `book.uploadedAt && !book.downloadedAt`：封面 `<img>` 加 `filter: grayscale(80%) opacity(0.6)` className
- 角标：右上角小标签 "未下载" / "Not Downloaded"（新增 i18n key）
- 现有 `LiaCloudDownloadAltSolid` 图标改为始终可见（不只 hover）

### 6. useScheduledSync hook

新建 `apps/readest-app/src/app/library/hooks/useScheduledSync.ts`：

```ts
const SYNC_INTERVAL_MS = 10 * 60 * 1000; // 10 min
const SYNC_DEBOUNCE_MS = 60 * 1000; // 60s

export function useScheduledSync(pullLibrary: () => void) {
  const lastTriggerRef = useRef(0);
  useEffect(() => {
    const trigger = () => {
      const now = Date.now();
      if (now - lastTriggerRef.current < SYNC_DEBOUNCE_MS) return;
      lastTriggerRef.current = now;
      pullLibrary();
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') trigger();
    };
    document.addEventListener('visibilitychange', onVisibility);
    const interval = setInterval(trigger, SYNC_INTERVAL_MS);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      clearInterval(interval);
    };
  }, [pullLibrary]);
}
```

- 在 `library/page.tsx` 内调用：`useScheduledSync(pullLibrary)`（pullLibrary 来自 `useBooksSync`）

## Decision (ADR-lite)

**Context**: iSungrow 私有部署要求"企业管控书库"语义 — 用户端只能从云端拉 admin 上传的书，不能往云端推 / 不能从本地或外部 feed 加书。现状代码 sync 已只拉元数据 + 封面不拉二进制，但 UI 层 8+ 个上传入口完全开放；同步只在 mount 时一次，没有定时机制；同步按钮藏在设置菜单深处。

**Decision**:

- **屏蔽范围**：全屏蔽（含 OPDS + Tauri open-with）
- **点击行为**：保留现状 inline 下载 + navigate（不动 `BookshelfItem`）
- **sync 按钮位置**：替换 import-books 按钮位置（最显眼）
- **定时策略**：visibility + setInterval 10min 双触发 + 60s debounce
- **feature flag 模式**：复用上次 `useExportEnabled` / `isExportEnabled` 双入口（hook + plain fn）

**Consequences**:

- ✅ 企业管控书库语义彻底落地
- ✅ 用户切回 tab 自动同步，没有"忘了刷新"的体验
- ✅ UI 改动集中在 LibraryHeader + Bookshelf 区域，组件级 wrap 即可
- ⚠️ OPDS / open-with 这些 dead UI 在代码里仍存在但不挂；后续清理需单开 task
- ⚠️ admin 端的"上传到云"接口不动 —— 后端不强制 readonly；用户用浏览器 devtool 直接调 API 仍能 push（这是产品边界，靠权限 + 信任，不靠前端拦截）

## Technical Notes

- `useExportEnabled` / `isExportEnabled` 已建立的双入口模式（hooks/export.ts + helpers/export.ts），新建 `useImportEnabled` 镜像复用。
- 同步按钮 UI 可参考 `SettingsMenu.tsx:317-329` 的现有"Synced X ago" Icon 写法。
- 定时同步 hook 放在 `apps/readest-app/src/app/library/hooks/`，跟 `useBooksSync` 同级。
- visibility/focus 监听器需要 cleanup（参考之前 useProgressSync 的 unsubscribe pattern）。
