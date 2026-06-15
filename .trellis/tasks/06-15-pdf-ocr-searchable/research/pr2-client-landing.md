# Research: PR2 客户端侧落点 — 扫描件占位 + 上传入队 + 轮询转正/降级

- **Query**: 把 PR1 已落地的扫描件判定信号接入导入流程 → 本地「处理中」占位（不可读、不写 books 表/不 sync）+ 上传 + 入队；轮询 `ocr_jobs`，done 后以新文件首次 create book 转正、failed 降级以原扫描件入库。给落点 + 最小改造建议。
- **Scope**: internal
- **Date**: 2026-06-15
- **Root**: `/Users/felix/repo/readest/apps/readest-app`

> 路径除非以 `docker/` 开头，否则相对 `apps/readest-app/`。
> 前置：PRD Decision 8（占位 = 纯客户端本地 pending 态，P2）+ `research/sync-mechanism.md`（hash 三位一体、`/sync` 增量轮询 LWW）+ `research/pr1-detect-landing.md` + `research/pr1-db-landing.md`（ocr_jobs service-role-only）。

---

## PR1 已落地什么（PR2 的输入面，已核实）

| 能力                                | 落点                                                                                                                                                                       | 状态                                               |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| 扫描件判定纯函数 `detectScannedPdf` | `src/utils/pdf.ts:48-101`（`isScanned`/`hasTextLayer`/`textCoverage`）                                                                                                     | ✅ 已落地 + 单测 `src/__tests__/utils/pdf.test.ts` |
| 判定信号写进 `book.metadata`        | `src/libs/document.ts:282-287`（PDF 分支 `open()` 内）：`metadata.isScanned/hasTextLayer/textCoverage`，`metadata.hasToc = pdfBook.toc != null`                            | ✅ 已落地                                          |
| `BookMetadata` 上 OCR 字段声明      | `src/libs/document.ts:84-92`（`pdfTextSamples` / `isScanned` / `hasTextLayer` / `textCoverage` / `hasToc`，全可选）                                                        | ✅ 已落地                                          |
| `uploadFile` 透传 `needsOcr`        | `src/libs/storage.ts:42-66`（参数 `needsOcr?: boolean`，`:64` 仅当 `!== undefined` 才进 body）                                                                             | ✅ 预留，**当前无调用方传值**                      |
| `upload.ts` 入队 `ocr_jobs`         | `src/pages/api/storage/upload.ts:36`（`needsOcr=false` 默认）+ `:109-121`（`if (needsOcr && bookHash)` insert `ocr_jobs {user_id, book_hash, src_key, status:'pending'}`） | ✅ 预留，dormant（客户端不传 → no-op）             |

**结论**：PR1 把「判定 → `book.metadata.isScanned`」与「`needsOcr` → 入队」两端都铺好了，**中间的客户端编排（占位 + 把 `needsOcr` 接上 + 轮询转正）全部留给 PR2**。`Book` 类型上**没有** `ocrStatus`/pending/placeholder 字段（已核实 `src/types/book.ts` grep 仅 `ReadingStatus = 'unread'|'reading'|'finished'`，`:18`）——PR2 需新增。

---

## Q1. 导入分叉点（importBook，bookService.ts）

### `importBook` 真实结构（核实后行号，与 PRD 中「约 :254-474」一致）

`importBook` 签名 `:254-265`，普通入库的关键步骤：

| 步骤                                                   | 行号                                                                             | 动作                                 | 占位态是否跳过                                                                 |
| ------------------------------------------------------ | -------------------------------------------------------------------------------- | ------------------------------------ | ------------------------------------------------------------------------------ | -------------------- | ---- |
| ① 打开文件、解析 metadata（判定信号已在此写入）        | `:306` `await new DocumentLoader(fileobj).open()`                                | 拿到 `loadedBook.metadata.isScanned` | **不跳过**（必须先 open 才知道是不是扫描件）                                   |
| ② 算文件 hash                                          | `:320` `hash = await partialMD5(fileobj!)`                                       | 原扫描件 hash                        | **不跳过**（占位也要这个 hash 作上传 key + ocr_jobs.book_hash）                |
| ③ 算 metaHash + 查重                                   | `:322-355`                                                                       | 聚合同书                             | 保留（去重仍要）                                                               |
| ④ 构造 `book: Book`                                    | `:358-384`（关键 `:366 metadata: loadedBook.metadata`）                          | 信号自动随 metadata 进对象           | **不跳过**（占位也是一个 Book 对象）                                           |
| ⑤ **落盘原文件到本地 Books 目录**                      | `:419-445`（`fs.createDir` + `getLocalBookFilename` + `fs.writeFile/copyFile`）  | 写本地 PDF                           | **保留**（占位要本端可读原文件用于上传 + failed 降级；本地落盘 ≠ 写 books 表） |
| ⑥ 落封面                                               | `:446-457`                                                                       | `getCover()` → 写 cover              | 保留（占位卡片要封面）                                                         |
| ⑦ **写 config + push 进 `books[]` + 更新 lookupIndex** | `:459-470`（`saveBookConfigFn` + `books.push(book)` + `lookupIndex.byHash.set`） | 进库内存数组                         | ⚠ **这是分叉关键**                                                             |
| ⑧ reimport 迁移 config / 清旧目录                      | `:471-501`                                                                       | metaHash 命中分支                    | 占位通常是新书，不命中                                                         |
| ⑨ 设 url/filePath + coverImageUrl                      | `:503-521`                                                                       |                                      | 保留                                                                           |
| ⑩ `return existingBook                                 |                                                                                  | book`                                | `:523`                                                                         | 返回给 `importBooks` | 保留 |

> 注意：`importBook` 内部**不写 `books` 表、不 sync、不上传**。它只动**本地** library 数组 + 本地磁盘（config/cover/原文件）。「写 books 表 / sync」发生在更外层（`importBooks` → `pushLibrary` → `/sync`，见 Q2）；「上传」发生在 `importBooks` 的 `transferManager.queueUpload`（见 Q4）。

### 最干净的分叉点 — 结论：**不在 importBook 内分叉，在 importBook 外 / 返回后**

判定信号已在 `:366` 进 `book.metadata.isScanned`。但 `importBook` 现有逻辑（落盘原文件 ⑤ + 写 config ⑦ + push library ⑦）对占位**几乎都要保留**——占位也是「本地有原文件 + 本地有 config + 在 library 数组里渲染」，差别只在：

- **占位不能进 sync**（不写 books 表）→ 这是 `importBooks` 外层 `pushLibrary` 的事，不是 importBook。
- **占位不可读** → 这是 library 卡片渲染 + reader 入口 gate 的事（Q3）。
- **占位要标 OCR 状态** → 在 `book` 对象上打一个新字段（Q2）。

因此**最小改造点是在 `:358-384` 构造 `book` 时给它打 OCR 占位状态**，而不是在 importBook 里再切一条平行落盘路径（会重复造轮子）。建议：

- **落点 A（推荐，最小）**：在 `:384` 之后插一段——`if (book.metadata?.isScanned && !existingBook) { book.ocrStatus = 'processing'; ... }`（字段见 Q2）。其余落盘/config/push 全复用普通路径。`importBook` 仍 `return book`。
- 真正「分叉」（不进 sync / 不可读 / 入队 / 轮询）全部上移到 **`importBooks`（`page.tsx:622-709`）拿到返回的 book 后**按 `book.ocrStatus === 'processing'` 分支处理（Q4/Q5）。理由：importBook 是纯 service（被 web/tauri/opds/demo 多路复用，`src/types/system.ts:148`），把「占位编排」塞进去会污染所有调用方；而 `importBooks` 是 library 页面的导入编排层，正是放分叉的地方。

**要跳过的只有一项**：占位**不要**走 `importBooks:650-653` 的 `transferManager.queueUpload(book)` 普通上传（那条不带 `needsOcr`）；占位要走一条带 `needsOcr=true` 的上传（Q4）。其余 importBook 内步骤全部保留。

---

## Q2. 占位态存储（库视图数据来源 + pending 占位存哪）

### 库视图数据从哪来（已核实，三层）

1. **内存（唯一渲染源）**：`useLibraryStore.library: Book[]`（`src/store/libraryStore.ts:8,94`）。派生 `visibleLibrary = library.filter(b => !b.deletedAt)`（`:127,165,215`）。库网格直接读 `visibleLibrary` / `currentBookshelf`。
2. **本地持久化**：`library.json`（`src/services/libraryService.ts:38-42` `saveLibraryBooks`，经 `safeSaveJSON` 写 `Books` 目录 + `.bak`）。`loadLibraryBooks`（`:18-36`）启动时读回。**注意 `:40` 落盘时 strip 掉 `coverImageUrl`**（blob URL 不持久），其余 `Book` 字段（含 `metadata` 与新加的 `ocrStatus`）整存。
3. **云端（books 表）**：经 `/sync`（`useBooksSync.ts` → `useSync`），**只对 `uploadedAt && !deletedAt` 的 synced book 生效**。

> 原文件二进制（PDF/封面）在 `Books/<hash>/` 目录（`getLocalBookFilename`/`getCoverFilename`），不在 IndexedDB 的 library.json 里。AppFileSystem（web 端 IndexedDB / tauri 端真实 FS）存的是这些二进制 + library.json。

### pending 占位最适合存哪 — 结论：**复用 `library: Book[]` + Book 上加状态字段**，不另立列表

理由（与 Decision 8「纯客户端本地 pending、不写 books 表、不 sync」吻合）：

- 库视图**只渲染** `useLibraryStore.library`（Q3）。占位若不进这个数组就不会显示——而 Decision 1/3 要求「本地显示处理中占位」。所以**必须进 library 数组**。
- 进 library 数组 → 自动随 `saveLibraryBooks` 落 `library.json`（满足「离线/重启后占位保持」AC）。
- **不写 books 表 / 不 sync 的隔离**靠两点（不需要单独列表）：
  - `book.uploadedAt` 占位期保持「原扫描件已上传」语义即可，但**关键是 sync 的 push 过滤**：`useBooksSync.ts:32-45 getNewBooks` 把 `library` 里 `!syncedAt || lastSyncedAtBooks < updatedAt` 的都推。要让占位不进 sync，需在 `getNewBooks` 过滤 `book.ocrStatus !== 'processing'`（**新增一行过滤**，最小改动），或在占位 book 上不 bump `updatedAt` 且不允许 pushLibrary（见下「与正常 book 区分」）。
  - 占位 book **绝不调用** `transformBookToDB` 走 push（push 入口在 `useBooksSync.ts:95 pushLibrary` / `:78 syncBooks(_, 'both')`）。

### 怎么和正常 book 区分 — 结论：**新增状态字段 `ocrStatus`，复用 metadata 已有 `isScanned`**

- `Book` 类型（`src/types/book.ts:67-135`）当前**无** ocr/pending/placeholder/status 字段（已核实）。`ReadingStatus`（`:18`）是阅读进度状态，语义不同，不要复用。
- **建议新增**（二选一，按 Decision 8「纯本端」倾向 A）：
  - **A（推荐，纯本端不进 DB）**：在 `Book` 顶层加 `ocrStatus?: 'processing' | 'failed'`（不设 `none`/`done`——done 即转正成普通 book，字段清空）。`ocrJobBookHash?: string`（=原扫描件 hash，轮询 `ocr_jobs` 的 key）。这俩**不进 `transformBookToDB`**（`src/utils/transform.ts:66`），天然不 sync。落 `library.json`（整存 Book）满足离线保持。
  - **B（PRD Requirements 提到的 `ocrStatus=failed` + PRD 数据段 `books` 表加 `ocr_status`）**：注意 PRD 数据段确实写了「`books` 表新增 `ocr_status`」，但那是给**转正后**的 book 记录 OCR 结局用（done/failed 入库后），**不是给占位**。占位（Decision 8）是纯本端，用 A 的本端字段；**转正/降级入库的 book** 再按需写 `metadata.ocrStatus` 或 books.ocr_status 列。
- **现有可复用字段**：`book.metadata.isScanned`（`document.ts:86`，PR1 已写）可作「这本是扫描件」的恒定标记；`book.metadata.hasTextLayer`/`textCoverage` 已在。但「占位/处理中」这个**运行态**没有现成字段，必须新增 `ocrStatus`（progress 用现有 `transferProgress` 机制即可，见 Q3，不必新加）。

---

## Q3. 库视图渲染占位卡片

### 库网格/列表组件链路（已核实）

- 容器：`src/app/library/components/Bookshelf.tsx`（grid/list 渲染 `currentBookshelf`）。
- 单元分发：`BookshelfItem.tsx`（`:413` `'format' in item` → `<BookItem>`，否则 `<GroupItem>`）。点击入口在 `BookshelfItem.tsx:160-178 handleBookClick` → `makeBookAvailable`（`:136-158`）→ `navigateToReader`。
- 卡片本体：`src/app/library/components/BookItem.tsx`（`:62-231`）。封面 `BookCover`（`:87`），标题/作者（`:138-158`），底部状态区（`:165-228`）。

### 现有可复用的 loading/uploading/error 态（已核实）

- **传输进度（uploading）**：`BookItem.tsx:188-201` —— `transferProgress !== null` 时渲染 `radial-progress` 环（`--value=transferProgress`）。进度来源 `booksTransferProgress[book.hash]`（`page.tsx:711-718 updateBookTransferProgress`，由 transferManager 回调驱动）。**占位上传阶段可直接复用这条**显示上传进度。
- **下载占位**：`BookshelfItem.tsx:277-279`——`book.uploadedAt && !book.downloadedAt` 时菜单给「Download」；`BookItem` 无独立「未下载」卡片态（封面直接渲染，点开时 `makeBookAvailable` 触发下载）。
- **私有锁标记**：`BookItem.tsx:115-128`（`book.isUserImported` → 左下角 lock 图标，icon-only，eink 友好）。**这是「在封面角上叠一个状态徽标」的现成范式**，占位「处理中」徽标可照抄此结构（换图标 + label）。
- **选中遮罩**：`BookItem.tsx:94-101`（`bg-black opacity-30` 全覆盖 + ring）。**「不可点开」的灰罩**可借鉴此遮罩样式。
- **错误态**：**无**现成 error 卡片态。失败目前走 `eventDispatcher.dispatch('toast', {type:'error'})`（`page.tsx:690`、`transferManager.ts:400-403`）。

### 渲染「处理中」不可点开占位 — 最小落点建议

1. **不可点开**：在 `BookshelfItem.tsx:160-178 handleBookClick` 开头加 gate——`if (book.ocrStatus === 'processing') { eventDispatcher.dispatch('toast', {message: _('Processing…')}); return; }`。这是唯一拦截阅读入口的点（`makeBookAvailable`/`navigateToReader` 都在它后面）。
2. **占位徽标 + 灰罩**：在 `BookItem.tsx` 封面区（`:74-129` 那个 `bookitem-main` div 内）按 `book.ocrStatus === 'processing'` 叠一层——复用 `:94-101` 的遮罩样式（半透明 overlay）+ 一个 spinner/「OCR处理中」徽标（复用 `:115-128` 的角标结构）。eink 注意：用 icon + 1px border，别只靠颜色（见 CLAUDE.md E-ink 规则）。
3. **进度（可选）**：若想显示「上传中 → 处理中」两阶段，上传阶段复用 `:188-201 radial-progress`（transferProgress），处理阶段（已上传、等 worker）显示静态「处理中」徽标。
4. **失败态（降级前的可见性）**：Decision 6 是 failed → 降级以原扫描件入库可读（清掉 `ocrStatus`），所以**失败后卡片回归普通可读 book**，不需要常驻 error 卡片；只在降级发生时 toast 提示一次即可。若产品要「failed 可手动重试」常驻入口，再在 `BookItem` 加 `ocrStatus==='failed'` 的角标 + 菜单项。

> i18n：新增文案（「处理中」「OCR 失败」等）走 `useTranslation` `_()`，跑 `/i18n` skill 提取（见 CLAUDE.md）。

---

## Q4. 上传传 needsOcr（最小改动点）

### 上传调用链（已核实，全程持有 `book` 对象）

```
importBooks (page.tsx:622)
  → transferManager.queueUpload(book)            // page.tsx:650-652 / :723
  → TransferManager.executeBookTransfer          // transferManager.ts:420-445
      → appService.uploadBook(book, progressHandler)   // :434
  → uploadBook (cloudService.ts:144-194)
      → uploadFileToCloud(fs, resolveFilePath, lfp, cfp, 'Books', handleProgress, book.hash)  // :180
      → uploadFile(file, localFullpath, handleProgress, hash, temp, needsOcr?)  // storage.ts:42-83
          → POST /api/storage/upload { ..., needsOcr }   // storage.ts:54-66
          → upload.ts:109-121 insert ocr_jobs            // 已落地
```

### 把 `needsOcr=true` 传进去的最小改动链（4 处，逐层透传一个布尔）

PR1 已把 `uploadFile` 的 `needsOcr` 参数和 `upload.ts` 的入队都铺好。缺的是**中间三层的透传 + 调用方传值**：

1. **`uploadFile`（storage.ts:42-66）** — ✅ 已有 `needsOcr` 参数，无需改。
2. **`uploadFileToCloud`（cloudService.ts:58-77）** — ⚠ 需加参数：`needsOcr?: boolean` 形参 + `:71` 调用 `uploadFile(file, localFullpath, handleProgress, hash, temp, needsOcr)` 透传。
3. **`uploadBook`（cloudService.ts:144-194）** — ⚠ 书籍正文上传那次（`:177-183`）传 `needsOcr`。来源：`book.metadata?.isScanned && book.ocrStatus === 'processing'`（封面那次 `:169-175` 不传/传 false）。可在 `uploadBook` 内部直接读 `book.metadata?.isScanned` 推导，**不必加参数**（最省）：`:180` 改 `uploadFileToCloud(..., book.hash, false /*temp*/, book.metadata?.isScanned === true)`。
4. **`appService.uploadBook` 接口**（`src/types/system.ts:151` `uploadBook(book, onProgress)`）+ `executeBookTransfer`（transferManager.ts:434）— **无需改**，因为 `book` 已全程透传，`needsOcr` 在 `uploadBook` 内部从 `book.metadata.isScanned` 派生。

**推荐最小方案**：只改 **2 处**——`uploadFileToCloud` 加透传参数（#2），`uploadBook` 在 `:180` 传 `book.metadata?.isScanned === true`（#3）。`needsOcr` 完全由 `book.metadata.isScanned`（PR1 已写）派生，无需在 transferManager/接口层加字段。

> ⚠ 入队点先于落桶（PRD Decision 2 警告）：`upload.ts:109-121` 在 insert `files` 行旁入队，但此刻预签名 PUT 还没执行（客户端拿到 url 后才 PUT）。worker 取文件前需确认落桶/可重试——这是 **worker 侧**职责（PR2 worker），客户端无需额外动作。
> ⚠ `isImportEnabled()` gate：`queueUpload`（transferManager.ts:88）和 `importBooks` 的 autoUpload（page.tsx:650）都受 `settings.autoUpload` + import-enabled 约束。占位上传必须确保走得通——若 `autoUpload` 关闭，占位的上传需**显式触发**（不能依赖 autoUpload），否则 worker 永远拿不到文件。建议占位分支**强制 queueUpload**（绕过 `settings.autoUpload` 判断，但仍受 `isImportEnabled` 服务层兜底）。

---

## Q5. 轮询 ocr_jobs（搭车 vs 独立 + 读取通道）

### 客户端现有 ~5s 同步轮询（已核实，PRD「~5s」实为这个）

- **books 同步节奏**：`SYNC_BOOKS_INTERVAL_SEC = 5`（`src/services/constants.ts:763`）。`useBooksSync.ts:70-87 handleAutoSync` 用 `throttle(..., 5000)`，**由 library 变化触发**（`:89-93` effect deps `[user, library]`），不是固定 `setInterval`。
- **定时 pull**：`useScheduledSync.ts`（`SYNC_INTERVAL_MS = 10*60*1000` + visibilitychange，`page.tsx:222` wired）。**10 分钟**级，太慢，不适合占位轮询。
- books 同步走 **`/sync` API**（`useSync` → `SyncClient` → `getAPIBaseUrl()+'/sync'`），**不是直连 supabase**。

### 能否搭车 — 结论：**不要搭 `/sync`，建独立轻量轮询**

- `/sync`（`src/pages/api/sync.ts`）是 books/notes/configs 的 LWW 双向增量同步，schema 固定（`type` ∈ books/notes/configs/replicas，`sync.ts:45`），把 `ocr_jobs` 塞进去会污染同步协议且语义不符（ocr_jobs 不是 LWW 用户数据）。
- `handleAutoSync` 由 `library` 变化触发（节流 5s），**不是稳定的定时器**——占位期间若 library 不变就不触发，无法稳定轮询。
- **推荐**：新建一个**独立 hook `useOcrJobsPolling`**（仿 `useScheduledSync` 的 setInterval + visibility 结构，但间隔取 ~5-10s），**仅当 library 里存在 `ocrStatus === 'processing'` 的 book 时启动**，全部转正/降级后停止（省请求）。这与现有「按需轮询」习惯一致，且不动 `/sync`。

### 客户端用什么读 `ocr_jobs` — 结论：**经新建 `/api` 路由（service-role），不直连 supabase**

已核实关键约束：

- **client 侧只用 `/api` 路由**：浏览器端唯一的直连 `supabase`（anon client）import 是 `src/utils/access.ts:1`（仅做 auth/getUserID/getAccessToken），**业务数据一律走 `/api`**（`fetchWithAuth` + `Authorization: Bearer <token>`，`src/utils/fetch.ts:14-23`）。
- **`ocr_jobs` 是 service-role-only**（`research/pr1-db-landing.md:13,116-125`）：SSO 后无 anon/authenticated JWT 在跑，anon client 读 `ocr_jobs` 会被 RLS 默认拒绝。**必须服务端用 `getSupabaseAdmin()`（service-role，bypass RLS，`src/utils/supabaseAdmin.ts:23-41`）读**。
- **结论**：新建 `src/pages/api/ocr/status.ts`（或 `/api/storage/ocr-status.ts`）—— 仿 `upload.ts` 结构：`validateUserAndToken`（`upload.ts:15`）→ `buildUserContext` 拿 `ctx.userNo` → `getSupabaseAdmin().from('ocr_jobs').select(...).eq('user_id', ctx.userNo).in('book_hash', [...])`。客户端 `fetchWithAuth('/api/ocr/status', { method:'POST', body: { bookHashes } })` 批量查自己占位书的 job 状态。
  - **务必按 `user_id = ctx.userNo` 过滤**（service-role bypass RLS，所有权要在 handler 里强制——与 `upload.ts:73` 的 inline per-user filter 同理；`pr1-db-landing.md` 反复强调 service-role 必须代码层强制 ownership）。

---

## Q6. 转正（done）/ 降级（failed）/ 清理占位

### done → 下载新文件 + 以新文件 hash 首次 create book

PRD Decision 4：worker 把 OCR 新文件上传到**新 key（新 hash）**，`ocr_jobs.done` 记 `{result_key, result_hash, has_toc}`。客户端轮询到 done 后：

**可复用的现成路径（避免造轮子）**：

1. **下载新文件**：`ocr_jobs.result_hash`/`result_key` 给定。新文件**未在本地**（新 hash）→ 走 `downloadBook`（`cloudService.ts:249-309`）。但 `downloadBook` 按 `getRemoteBookFilename(book)`（含 `book.hash`）推 key（`:296`），所以需要先有一个 `hash = result_hash` 的 book 对象，下载才会去对的 key。
2. **以新文件 hash 首次 create book**：**最干净是复用 `importBook` 本身**——把下载到本地的新文件（OCR 后 PDF）当一次**普通本地导入**喂给 `importBook`：
   - 它会 `:320` 重算 hash（= 新文件 partialMD5，应等于 worker 记的 `result_hash`）、重新 `open()` 解析（新文件有文本层 → `metadata.isScanned=false` → **不再占位**）、落盘/写 config/push library（`:419-470`）——**全套转正逻辑零新增**。
   - 且新文件含 OCR 文本层 + （PR3）目录，`open()` 自然得到 `hasTextLayer=true`，正文可搜索可划词（满足 AC）。
   - reimport 路径（`:395-417` metaHash 命中）会让新文件**继承占位书的 config/笔记目录**（`:471-501` 迁移 config）——若希望转正书复用占位期的任何用户数据，metaHash 命中即自动迁移；若占位期无任何用户数据则走全新 create（`:459-470`）。
   - **关键**：转正后的新 book 是 `isUserImported` 普通可读 book，**此时才进 sync**（首次 create → `getNewBooks` 推它，写 books 表），完全符合 Decision 8「OCR 完成后客户端才以新文件 hash 首次 create book 入库」。
3. **下载新文件到本地的最小做法**：因新文件是另一个 user 的同账号 key（worker 用 service-role 传到 `<userNo>/Readest/Books/<result_hash>/...`），客户端 `downloadFile`（`storage.ts:163`）/ `downloadCloudFile`（`cloudService.ts:196-206`）按 `result_key` 直接拉字节到本地临时路径，再喂 `importBook(localPath, ...)`。或先造一个 stub book（hash=result_hash）调 `downloadBook` 再 `importBook` 本地文件。**推荐：直接 downloadFile(result_key) → 本地文件 → importBook(本地文件)**，最直白。

### failed → 以原扫描件入库（降级，可读但不可检索）

PRD Decision 6：失败降级保书。占位书的**原扫描件已在本地**（importBook 落盘 ⑤ `:419-445` 没删）。降级 = **把占位 book 转成普通可读 book**：

- **最小做法**：占位 book 的 `hash` 本就是原扫描件 hash，原文件在本地。降级只需：清 `book.ocrStatus`（移除 processing/置 failed）→ 解除 Q3 的「不可点开」gate → 让它进 sync（`getNewBooks` 不再被 `ocrStatus==='processing'` 过滤）。**不需要重新 import**（文件已在、book 已在 library）。
- 标 `ocrStatus=failed`（PRD AC）：可写 `book.metadata.ocrStatus = 'failed'`（metadata 自由 jsonb，`transform.ts:105/153` round-trip，不污染 metaHash）或 books.ocr_status 列（若按 PRD 数据段加了列）。这步是「转正入库」——原扫描件首次进 sync。
- 「可手动重试」：保留 `ocrStatus=failed` 标记 + UI 入口（Q3 第 4 点），重试 = 重新 `uploadFile(needsOcr=true)` 触发新 `ocr_jobs`。

### 清理占位的点

- **done 转正后**：占位 book（原扫描件 hash）与新 book（result_hash）是**两个不同 hash**。需删占位：
  - 本地 library 数组：`useLibraryStore` 把占位 book `deletedAt` 置值（从 `visibleLibrary` 消失）或直接移除 + `saveLibraryBooks`（`libraryStore.ts:187`）。
  - 本地原扫描件文件 + 目录：`fs.removeDir(getDir(占位book), 'Books', true)`（参照 importBook reimport 清旧目录 `:492-493`）。
  - **占位从未进 books 表**（Decision 8），所以**无需删云端 books 行**——只清本地。原扫描件云文件（worker 取过的 src_key）：PRD Open Q5「原文件是否保留备份，默认转正后清理」——若清，调 `deleteCloudFile(src_key)`（`cloudService.ts:21-56 deleteBook` 'cloud' 分支范式），但这通常**由 worker 或后端清更稳**（客户端清需自己 service-role，不该客户端做）。**建议客户端只清本地占位 + 本地原文件**；云端 src_key 清理留 worker/后端。
- **failed 降级时**：占位 book **原地转正**（同 hash），**不删**，只改状态。无清理动作。
- **`ocr_jobs` 行清理**：done/failed 终态行的删除是 worker/后端 housekeeping，不是客户端职责。

---

## 改造点汇总（最小落点清单）

| #   | 改造点                      | 文件:行                                                                       | 动作                                                                                               |
| --- | --------------------------- | ----------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| 1   | `Book` 加占位状态字段       | `src/types/book.ts:67-135`                                                    | 加 `ocrStatus?: 'processing'\|'failed'` + `ocrJobBookHash?: string`（纯本端，不进 transform）      |
| 2   | importBook 给扫描件打占位态 | `src/services/bookService.ts:384` 后                                          | `if (book.metadata?.isScanned && !existingBook) book.ocrStatus='processing'`                       |
| 3   | importBooks 分叉占位编排    | `src/app/library/page.tsx:633-655`（processFile 内 / 返回后）                 | 按 `book.ocrStatus==='processing'` 走「强制带 needsOcr 上传」而非普通 autoUpload；不进 pushLibrary |
| 4   | sync push 过滤占位          | `src/app/library/hooks/useBooksSync.ts:35-40 getNewBooks`                     | 过滤 `book.ocrStatus !== 'processing'`（占位不进 sync）                                            |
| 5   | uploadBook 派生 needsOcr    | `src/services/cloudService.ts:180`（+ `uploadFileToCloud:58-77` 加透传参数）  | 正文上传传 `book.metadata?.isScanned === true`                                                     |
| 6   | 占位不可点开 gate           | `src/app/library/components/BookshelfItem.tsx:160-178 handleBookClick`        | 开头 `if (ocrStatus==='processing') { toast; return }`                                             |
| 7   | 占位卡片渲染                | `src/app/library/components/BookItem.tsx:74-129`（封面区）                    | 叠遮罩 + 「处理中」角标（复用 `:94-101` 遮罩 + `:115-128` 角标范式）                               |
| 8   | 轮询 hook（新建）           | 新 `src/app/library/hooks/useOcrJobsPolling.ts`（仿 `useScheduledSync.ts`）   | 有 processing book 才轮询；调 `/api/ocr/status`                                                    |
| 9   | ocr_jobs 查询 API（新建）   | 新 `src/pages/api/ocr/status.ts`（仿 `src/pages/api/storage/upload.ts`）      | `getSupabaseAdmin()` 读 + 强制 `user_id=ctx.userNo`                                                |
| 10  | done 转正                   | 复用 `importBook`（`bookService.ts:254`）+ `downloadFile`（`storage.ts:163`） | 下载 result_key → importBook(本地新文件) → 清占位                                                  |
| 11  | failed 降级                 | `useLibraryStore` + `book.metadata.ocrStatus='failed'`                        | 原地清 `ocrStatus`、解 gate、放行 sync                                                             |
| 12  | 清理占位                    | `libraryStore.ts:187` + `fs.removeDir`（仿 `bookService.ts:492`）             | done 后删本地占位 book + 原文件目录（云端 books 行无需删——从未写）                                 |
| 13  | i18n                        | `useTranslation` `_()` 新文案                                                 | 跑 `/i18n` 提取                                                                                    |

---

## Caveats / 不确定

- **新文件 hash 是否真的不同**：转正依赖「OCR 新文件 partialMD5 ≠ 原扫描件 partialMD5」。`partialMD5`（`src/utils/md5.ts`）只读部分字节——`sync-mechanism.md:269` 已留此 caveat：若 OCR 仅在文件尾追加文本层而 partialMD5 不覆盖尾部，hash 可能不变 → 转正会撞回原 hash。**ocrmypdf 重写整个 PDF 结构（非纯尾部追加），hash 几乎必变，但需实现期用真实 OCR 产物验证 partialMD5 确实变化**。worker 记 `result_hash` 应以「客户端 partialMD5(新文件)」口径一致计算，避免两端 hash 算法不一致导致 key 对不上。
- **占位是否真要本地落盘原文件**：Decision 8 要求占位可上传（worker 取文件）+ failed 降级可读 → 原文件**必须本地有**。所以 importBook 的落盘步骤（⑤ `:419-445`）对占位**不能跳过**。web 端原文件落 IndexedDB，确认大 PDF（扫描件常 >100MB）落 IndexedDB 的容量/性能可接受（实现期验证；tauri 端落真实 FS 无虑）。
- **autoUpload 关闭时占位上传**：`settings.autoUpload` 关闭时普通导入不自动上传（`page.tsx:650`）。占位**必须**上传否则 worker 无文件 → 占位分支需绕过 `autoUpload` 判断强制 `queueUpload`（仍受 `isImportEnabled` 服务层兜底，`transferManager.ts:88`）。需产品确认「即使关 autoUpload，扫描件也强制上传以触发 OCR」。
- **多端一致性**（Decision 8 已知代价）：占位仅上传端本地可见（不进 sync），其它端在转正（新 book 首次 create + sync）后才见到。LWW 下转正书的传播是常规 books sync，无新风险。
- **PRD 数据段 `books.ocr_status` 列 vs Decision 8 纯本端**：二者不冲突——占位用**本端 `Book.ocrStatus`**（不进 DB）；转正/降级**入库的 book** 若要记 OCR 结局，再用 `books.ocr_status` 列或 `metadata.ocrStatus`。实现期需明确两者边界，别把占位状态误写进 books 表（违反 Decision 8）。
- **未追**：`/api/ocr/status` 是否要顺带返回 `result_key/result_hash/has_toc`（done 时客户端直接拿来下载/建 book，省二次查）——建议返回，一次轮询拿全转正所需信息。`safeSaveJSON`（`persistence.ts`）对大 library.json 的写性能未测。
