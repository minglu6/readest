# Research: 客户端 ↔ 自建 Supabase 书籍同步机制

- **Query**: 研究客户端↔自建Supabase的书籍同步机制，为「服务端 OCR 处理后另存新文件、库内书籍切换指向新文件」做架构设计
- **Scope**: internal
- **Date**: 2026-06-15
- **Root**: `/Users/felix/repo/readest/apps/readest-app`

> 注意：所有路径相对 `apps/readest-app/`，除非另注 `docker/`。

---

## TL;DR（对 OCR 设计最关键的 5 条）

1. 一本书 = `(user_id, book_hash)` 主键。`book_hash` 由**文件内容 partialMD5** 生成（`bookService.ts:320`）。换文件 → hash 变 → **变成另一本书**。
2. 存储桶 key 命名规则 = `<userNo>/Readest/Books/<book_hash>/<safe-title>.<ext>`（s3 模式则文件名也是 hash）。key 里**嵌了 book_hash**。
3. 元数据走 `books` 表，文件走 `files` 表，二者**仅通过 `book_hash` 字符串弱关联**，没有外键。`books` 表里**没有任何字段指向桶里的文件 key**。
4. 同步是**增量轮询**（无 realtime）：客户端按 `updated_at / deleted_at` 游标 GET `/sync`，每 ~5s 一次。冲突策略 = **last-write-wins（比 updatedAt / deletedAt 取大者）**。
5. 已有"换文件保同一本书"的**部分先例**：reimport 时若 `metaHash` 命中（同书不同文件），会**改写 `existingBook.hash` 为新文件 hash 并迁移 config 目录**（`bookService.ts:395-417, 471-478`）—— 但这条路径是**客户端本地重导入**触发的，不是服务端驱动。

---

## Q1. 书籍文件上传路径

### 调用链

`uploadBook()` (`src/services/cloudService.ts:144`) → `uploadFileToCloud()` (`cloudService.ts:58`) → `uploadFile()` (`src/libs/storage.ts:42`) → POST `/api/storage/upload`。

- `cloudService.ts:177-183`：书籍正文上传。
  - 本地路径 `lfp = getLocalBookFilename(book)`
  - 云端 key `cfp = `${CLOUD_BOOKS_SUBDIR}/${getRemoteBookFilename(book)}``
- `cloudService.ts:169-175`：封面 `cover.png` 单独上传，key = `${CLOUD_BOOKS_SUBDIR}/<hash>/cover.png`。
- `CLOUD_BOOKS_SUBDIR = 'Readest/Books'`（`src/services/constants.ts:34`）。

### 上传实现（签名 URL 直传，不经 Worker body）

`uploadFile` (`storage.ts:42-78`)：

1. POST `/api/storage/upload`，body `{ fileName, fileSize, bookHash, temp }`。
2. 服务端返回 `{ uploadUrl }`（预签名 PUT URL）。
3. web 端 `webUpload(file, uploadUrl)`，tauri 端 `tauriUpload(uploadUrl, localFullPath, 'PUT')`（`storage.ts:65-69`）。

### 服务端 upload handler（`src/pages/api/storage/upload.ts`）

- `upload.ts:54`：`fileKey = `${ctx.userNo}/${fileName}``（`fileName`已含`Readest/Books/<hash>/...` 前缀）。
- `upload.ts:59-90`：先查 `files` 表是否已有同 `file_key` 记录；没有则 INSERT 一行 `{ user_id, book_hash, replica_kind, replica_id, file_key, file_size }`。
- `upload.ts:93`：`getUploadSignedUrl(fileKey, objSize, 1800)` 生成 30 分钟有效的预签名 PUT。
- ⚠️ **note**：若 `file_key` 已存在，复用旧 `file_size`，**不更新 `files` 行**（`upload.ts:71-72`）。覆盖同 key 的 OCR 文件时这点要留意。

### 桶里的 key 命名规则（`src/utils/book.ts:19-28` `getRemoteBookFilename`）

```
getStorageType() === 'r2'  →  `${hash}/${safe(sourceTitle||title)}.${ext}`
getStorageType() === 's3'  →  `${hash}/${hash}.${ext}`
```

完整桶 key（含 user 前缀，r2 模式）：

```
<userNo>/Readest/Books/<book_hash>/<safe-title>.<ext>
```

- `getStorageType()` 默认 `'r2'`（`src/utils/storage.ts:8`，由 `NEXT_PUBLIC_OBJECT_STORAGE_TYPE` 覆盖）。
- **key 含 `book_hash`，含 `userNo`，不含 `metaHash`**。
- 桶名：默认桶（书籍）= `readest-files`；temp 图片桶 = `TEMP_STORAGE_PUBLIC_BUCKET_NAME`（`upload.ts:33`）。
- `safeFilename` 来源：`book.sourceTitle || book.title`，经 `makeSafeFilename`（`book.ts:30`）。

---

## Q2. 元数据同步（books 表）

### push/pull 入口

- 客户端：`SyncClient.pullChanges()` / `pushChanges()`（`src/libs/sync.ts:34, 66`），打到 `getAPIBaseUrl() + '/sync'`。
- 服务端 route handler：`src/pages/api/sync.ts`（`GET` = pull，`POST` = push，同文件）。注意 **不在** `src/pages/api/sync/` 目录下（那里只有 replicas）。
- 字段映射：`src/utils/transform.ts` `transformBookToDB`(`:66`) / `transformBookFromDB`(`:113`)。

### `books` 表 schema（`docker/volumes/db/init/schema.sql:4-25`）

```sql
CREATE TABLE public.books (
  user_id        uuid NOT NULL,
  book_hash      text NOT NULL,
  meta_hash      text NULL,
  format         text NULL,
  title          text NULL,
  source_title   text NULL,
  author         text NULL,
  "group"        text NULL,        -- deprecated
  tags           text[] NULL,
  created_at     timestamptz DEFAULT now(),
  updated_at     timestamptz DEFAULT now(),
  deleted_at     timestamptz NULL,
  uploaded_at    timestamptz NULL,
  progress       integer[] NULL,
  reading_status text NULL,
  group_id       text NULL,
  group_name     text NULL,
  metadata       json NULL,
  CONSTRAINT books_pkey PRIMARY KEY (user_id, book_hash),
  CONSTRAINT books_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE
);
```

> ⚠️ docker init schema **没有** `cover_url` / `collections` / `added_to_shelf_at` / `is_user_imported` 列。这些是 admin 侧/后续 migration 加的（`supabase/migrations/0002_book_cover_and_collections.sql`、`0007`、`0008`），TS 侧 `DBBook`（`src/types/records.ts:1-38`）已包含。设计 OCR 时若需新列要走 migration。

**关键观察**：`books` 表里**没有 file_key / file_url / 任何文件引用列**。文件指向完全靠约定 —— 由 `book_hash` + `getRemoteBookFilename()` 在客户端**重新推导出 key**，再去 `files` 表 / 桶里取。

### 同步方向 & 冲突解决

- **双向**：`syncBooks(books, op)`，`op` ∈ `push|pull|both`（`src/hooks/useSync.ts:222`）。
- **冲突 = last-write-wins**，在 POST handler 逐条比较（`src/pages/api/sync.ts:262-278`）：
  ```
  clientIsNewer = clientDeletedAt > serverDeletedAt || clientUpdatedAt > serverUpdatedAt
  ```

  - client 更新 → `toUpdate`（upsert，`onConflict: 'user_id,book_hash'`，`sync.ts:299-301`）。
  - server 更新 → 把 server 行作为 authoritative 返回（`sync.ts:276`），客户端覆盖本地。
- 无版本号，纯时间戳比较。`updated_at` / `deleted_at` 均为 ISO 字符串列。

---

## Q3. server → client 变更传播

### 机制 = 增量轮询（**无 realtime、无 WebSocket**）

- pull cursor = `since`（ms 时间戳）。GET `/sync?since=<ms>&type=books&...`（`sync.ts:43`）。
- 服务端查询条件（`src/pages/api/sync.ts:92`）：
  ```sql
  ... WHERE user_id = <userNo>
        AND (updated_at > since OR deleted_at > since)
      ORDER BY updated_at DESC
  ```
  → **增量游标就是 `updated_at` / `deleted_at`**。任何一列被服务端改大，下次 pull 即被带回。
- 客户端游标存储：`settings.lastSyncedAtBooks`（`useSync.ts:99, 143`），pull 后用 `computeMaxTimestamp`（取 records 的 max(updated_at, deleted_at)，`useSync.ts:23-36`）回写。
- pull 时会**回退 1 天**重叠窗口防漏（`useSync.ts:104` `lastSyncedBooksAt - ONE_DAY_IN_MS`），>3 天未同步则 `since=0` 全量。

### 轮询节奏

- `useBooksSync.ts:70-87` `handleAutoSync`：节流 `SYNC_BOOKS_INTERVAL_SEC * 1000`（=5s，`constants.ts:763`），library 变化时触发 `syncBooks(newBooks, 'both')`。
- 启动时 `pullLibrary()`（`useBooksSync.ts:124`）：library 为空时 `since=0` 全量拉。
- 相关常量：`SYNC_PROGRESS_INTERVAL_SEC=3`、`SYNC_NOTES_INTERVAL_SEC=5`、`SYNC_BOOKS_INTERVAL_SEC=5`（`constants.ts:761-763`）。

### 拉到变更后客户端如何应用（`src/app/library/hooks/useBooksSync.ts:127` `updateLibrary`）

- `useBooksSync.ts:139-157` `processOldBook`：本地已有同 `hash` 的书 → **按 updatedAt 取大者 merge**（`matchingBook.updatedAt >= oldBook.updatedAt`）。
- `useBooksSync.ts:170-173`：library 里没有、且 `uploadedAt && !deletedAt` 的 synced book → 当新书加入，下载封面。
- ⚠️ **关键限制**：`updateLibrary` 只 merge 元数据 + 下封面，**不会因为元数据变更而重新下载书籍正文文件**。正文文件下载只在用户打开书 / `downloadBook` 显式触发（`cloudService.ts:249`），且 `downloadBook` 默认 **`if (!exists)` 才下**（`cloudService.ts:262-264`），除非传 `redownload=true`。

> **对 OCR 设计的影响**：如果只在服务端改 `books` 行而**保持 book_hash 不变 + 桶 key 不变**，客户端拉到新元数据后**不会重新下载已存在的本地文件**（hash/key 没变，本地文件还在，被视为已下载）。要让客户端拿到新 OCR 文件，要么 (a) 改 hash/key 让它变成"未下载"，要么 (b) 走 `redownload` 强制覆盖路径（目前无服务端驱动的触发器）。

---

## Q4. book 的唯一标识

### 主键

- DB 主键：`PRIMARY KEY (user_id, book_hash)`（`schema.sql:23`）。
- 客户端 `Book.hash`（`src/types/book.ts:73`）即 `book_hash`。

### hash 怎么生成（`src/services/bookService.ts:320`）

```ts
const hash = isPseStream ? md5(file as string) : await partialMD5(fileobj!);
```

- **`book.hash` = 书籍文件内容的 partialMD5**（`src/utils/md5.ts`）。**它是文件指纹，换文件就变。**
- `book.metaHash`（`book.ts:75`）= `getMetadataHash(metadata)` = md5(`title|authors|identifiers`)（`src/utils/book.ts:319-336`）。**metaHash 与文件内容无关，只看元数据**，用来聚合"同一本书的不同文件/版本"。

### 文件引用字段

- `books` 表**无文件引用列**。文件 key 由 `getRemoteBookFilename(book)` 从 `book.hash` 推导（`book.ts:19`）。
- `files` 表通过 `book_hash` 列与书弱关联（`schema.sql:86`，可空，无外键），主键是 `files.id (uuid)`，`file_key` 有 UNIQUE 约束（`schema.sql:93`）。
- `book.uploadedAt`（`book.ts:124`）= 文件已上传标记；`downloadedAt` / `coverDownloadedAt` = 本地存在标记。

### 换文件但要"同一本书"——哪些稳定 / 哪些变

| 字段                                                             | 换文件后                    | 说明                 |
| ---------------------------------------------------------------- | --------------------------- | -------------------- |
| `book_hash` (`hash`)                                             | **变**（新文件 partialMD5） | 它就是文件指纹       |
| 桶 key (`<userNo>/Readest/Books/<hash>/...`)                     | **变**（含 hash）           | 跟随 hash            |
| `meta_hash`                                                      | **不变**（除非改元数据）    | 内容稳定锚点         |
| `title/author/format/metadata`                                   | 不变                        |                      |
| DB 主键 `(user_id, book_hash)`                                   | **变** → 实际是新行         | 这是核心难点         |
| `book_configs` / `book_notes`（也以 `book_hash` 为主键的一部分） | 需迁移到新 hash             | 见 schema.sql:46, 73 |

> **结论**：当前架构里"换文件"天然 ≠ "同一本书"，因为 hash=指纹=主键=桶 key 三位一体绑定。"保持同一本书但换文件"必须**手动迁移所有以 book_hash 为键的关联**（books / book_configs / book_notes / files），与现有 reimport 逻辑（Q5）做法一致。

---

## Q5. 删除 / 替换文件的现有先例

### A. reimport 同书不同文件（**最接近 OCR 场景的先例**，纯客户端）

`src/services/bookService.ts:336-417`，`importBook` 内：

- `:338-351`：新导入文件的 hash 不在库里，但 `metaHash:format` 命中已有书（`byMetaKey`）→ 判定为"同书不同文件"（`metaHashMatch = true`），记下 `oldBookDir`。
- `:395-406`：**改写 existingBook 指向新文件**：
  ```ts
  existingBook.hash = hash;           // ← 换成新文件 hash
  existingBook.format = book.format;
  existingBook.metaHash = metaHash;
  existingBook.title / sourceTitle / author / metadata = ...;
  existingBook.uploadedAt = null;     // ← 标记需重新上传
  existingBook.downloadedAt = Date.now();
  ```
- `:471-478`：**迁移 config 目录**，把旧目录的 config 写到新 `<hash>` 目录，并把 `config.bookHash` / `config.metaHash` 改成新值。
- `mergeBooks()`（`:353`，定义在 bookService 别处）聚合同 metaHash 书的最佳 config。

> 这套逻辑证明：项目里**已有"book 实体保留、hash/文件指向被替换"的范式**。OCR 服务端方案可借鉴：服务端生成新文件 → 计算新 hash → 把书行的 hash/key 迁移到新值，同时迁移 configs/notes。**但现有这套是本地 import 触发的，没有服务端驱动入口。**

### B. deleteBook（删本地 / 云 / 两者，`src/services/cloudService.ts:21-56`）

- `:44-55`：删云文件 = 对 `getRemoteBookFilename(book)` + `cover.png` 调 `deleteCloudFile(cfp)`（DELETE `/api/storage/delete`，软删 `files.deleted_at`，见 RLS `schema.sql:104`）。
- 删后 `book.uploadedAt = null`。

### C. uploadBook 覆盖上传（`src/services/cloudService.ts:144-194`）

- 直接对当前 `book.hash` 推导出的 key 上传，会命中 upload handler 的"file_key 已存在则复用旧 size、不再 insert"分支（`upload.ts:71-72`）→ **覆盖桶里同 key 对象，但 `files` 行的 `file_size` 不更新**。
- 上传完置 `uploadedAt/downloadedAt = now`、`deletedAt = null`、`updatedAt = now`。

### D. downloadBook 强制重下（`src/services/cloudService.ts:249-309`）

- `downloadBook(..., redownload=true)`（`:255`）→ `needDownBook = !exists || redownload`（`:263-264`）→ 即使本地已有也覆盖下载。**这是"服务端换了文件后让客户端拿到新字节"的现成客户端入口**，但目前没有自动触发它的服务端信号（要靠 hash 变化或显式调用）。

### E. 管理端 → 用户端的 admin 文件回源（重要！）

`src/pages/api/storage/download.ts` `processFileKeys`（`:166`）+ `applyAdminSourceFallback`（`:303` 附近）：

- 用户请求下载某 `fileKey`，若用户自己的 `files` 表里没有该记录（`:190 missingFileKeys`），会：
  1. **同 book_hash 回退**（`:192-232`）：按 `book_hash` + 扩展名在 `files` 表找同书其它文件 key。
  2. **admin 源回退**（`:235-243`）：probe 管理端 `${ADMIN_API_BASE_URL}/api/admin/binary?hash=<hash>`，命中则塞一个哨兵记录 `__admin_stream__:<hash>:<ext>`（`:260-261`），由 `/api/storage/admin-stream` 代理管理端 MinIO 字节。
- 这说明**管理端推书的字节回源已有成熟通道**，OCR 若放管理端处理可复用此回源/哨兵机制（admin-stream 代理 + `book_hash` 关联）。

---

## 相关文件清单

| 文件:行                                       | 作用                                              |
| --------------------------------------------- | ------------------------------------------------- |
| `src/libs/storage.ts:42`                      | `uploadFile` 客户端上传（签名 URL 直传）          |
| `src/libs/storage.ts:163`                     | `downloadFile` 客户端下载                         |
| `src/libs/storage.ts:221`                     | `deleteFile` 软删                                 |
| `src/libs/sync.ts:34,66`                      | `SyncClient.pullChanges/pushChanges`              |
| `src/services/cloudService.ts:144`            | `uploadBook`                                      |
| `src/services/cloudService.ts:249`            | `downloadBook`（`redownload` 入口）               |
| `src/services/cloudService.ts:21`             | `deleteBook`                                      |
| `src/services/bookService.ts:320`             | `book.hash = partialMD5(file)` 生成               |
| `src/services/bookService.ts:336-417,471-478` | reimport 换文件保实体先例                         |
| `src/pages/api/sync.ts:30`                    | sync GET（增量 pull，游标 updated_at/deleted_at） |
| `src/pages/api/sync.ts:179`                   | sync POST（push，LWW 冲突解决 :262-278）          |
| `src/pages/api/storage/upload.ts:54-93`       | 生成 file_key、insert files 行、签名 PUT          |
| `src/pages/api/storage/download.ts:166`       | `processFileKeys` + admin 回源哨兵                |
| `src/utils/transform.ts:66,113`               | Book ↔ DBBook 字段映射                            |
| `src/utils/book.ts:19-37`                     | key/文件名推导（含 hash）                         |
| `src/utils/book.ts:319-336`                   | `getMetadataHash`（metaHash）                     |
| `src/hooks/useSync.ts`                        | 同步 orchestration、游标 lastSyncedAt             |
| `src/app/library/hooks/useBooksSync.ts`       | 轮询触发 + synced books 应用到 library            |
| `src/types/book.ts:67-135`                    | `Book` 类型                                       |
| `src/types/records.ts:1-38`                   | `DBBook` 类型（含 cover_url/collections）         |
| `docker/volumes/db/init/schema.sql:4-110`     | books/book_configs/book_notes/files 建表          |

---

## Caveats / Not Found

- **没找到任何服务端驱动的"换文件 / 重下"触发器**。现有"换文件保实体"逻辑（Q5-A）只在客户端 reimport 时跑。服务端 OCR 替换文件要新设计：要么改 hash 让客户端把它当未下载书自动拉（但会变成新 DB 行，需迁移 configs/notes），要么保 hash 改字节 + 引入显式 `redownload` 信号（当前无此信号通道）。
- **docker init schema.sql 与 TS 侧 DBBook 字段不完全一致**：schema.sql 没有 `cover_url`/`collections`/`added_to_shelf_at`/`is_user_imported`，这些在 `apps/readest-app/supabase/migrations/0002,0007,0008` 里。OCR 若加列要明确写哪份 migration。
- `applyAdminSourceFallback` 完整实现（`download.ts:303` 之后）只读了前半，封面/raw 区分逻辑（`:318-327`）已确认但未逐行展开；如要复用 admin 回源建议再细读 `download.ts:286-360`。
- 未追 `partialMD5` 具体读取多少字节（`src/utils/md5.ts`）；若 OCR 在文件尾部追加文本层，需确认 partialMD5 是否覆盖被改区域以判断 hash 是否真会变。
