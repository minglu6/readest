# 用户上传 PDF 自动 OCR 可检索化

## Goal

用户上传**扫描件 PDF**（无文本层、无法检索）后，由**服务端 OCR 队列**异步生成带隐藏文本层的可检索 PDF，并**解析其印刷目录页生成文章级 outline**，处理完成后才以该新文件正式入库。让扫描件期刊/书籍既能正文检索、划词笔记，又能按目录跳转。

## Decisions（brainstorm 已对齐，不再重议）

1. **执行位置 = 服务端处理队列**。不在客户端 WASM、不在桌面端 Tauri 原生；统一后端 worker，全平台一致受益。
2. **触发机制 = 应用层入队**（Q1）。`/api/storage/upload`（`src/pages/api/storage/upload.ts:74-90`）写 `ocr_jobs` 表入队，worker 轮询。不引入 MinIO 桶事件 / pg_net / pg_cron / 独立消息队列。⚠ 入队点是"上传意图"阶段，文件未必已落桶，worker 取文件前需确认存在/可重试。
3. **入库时机 = 处理完才入库**（Q3）。OCR 完成前该书不进正常可读库，本地仅显示「处理中」占位（不可读）。
4. **切换契约 = 占位 → 转正入库**（Q2 校正）。
   - 导入扫描件 → 本地「处理中」占位 → 上传原文件 + 入 `ocr_jobs`（`metaHash` 作去重锚点，防重复上传）。
   - worker OCR 产出带文本层新文件 +（best-effort）解析目录生成 outline → 上传新 key → `ocr_jobs` 置 `done`，记 `{metaHash, 新文件 key/hash, hasToc}`。
   - 客户端轮询到 `done` → 下载新文件 → **以新文件自身 hash 首次正式入库可读** → 清理占位 + 原扫描件文件。
   - 新文件直接以自身 hash 作 book 身份，**不改写已有 hash、不迁移 config**（无存量身份需保留）。
5. **目录 = 解析印刷目录页生成**（Q5/Q6）。OCR 后定位印刷目录页（如《阳光》第 5 页），解析栏目/文章标题 + 页码生成**文章级** outline，处理目录页标注页码 ↔ PDF 物理页码的偏移。复用 `refer/pdf_outline`（`set_pdf_toc` 写入、`verify_toc_alignment` 校验）。
6. **OCR 失败降级**（Q4）。自动重试有限次（默认 3），仍失败则降级为「原扫描件直接入库（不可检索）」+ 标 `ocrStatus=failed`，可手动重试。**保证不丢书**，检索为 best-effort。
7. **目录失败不阻塞**（默认）。目录解析独立于 OCR 之后，失败则 `hasToc=false` 无目录入库，不影响可检索性与入库。
8. **占位 = 纯客户端本地 pending 态**（实现设计，P2）。「处理中」占位不写 `books` 表、不进 sync，仅本端 UI + 本地持久化；OCR 完成后客户端才以新文件 hash **首次 create** book 行入库。worker **不写 `books`/`configs`/`notes`**，只更新 `ocr_jobs` + 上传新文件；由客户端轮询 `ocr_jobs` 领取 `done` 后建 book。规避删旧建新迁移、保 worker 职责单一。代价：占位仅上传端可见，其它端在转正后才见到该书（可接受的最终一致，后续可增强多端占位）。
9. **OCR 产物交接 = worker 传临时 key、客户端算 hash 入库**（实现设计，避免跨语言 hash 复刻）。worker 用 MinIO 直连把 OCR 新文件传到中性临时 key（如 `<userNo>/Readest/_ocr_tmp/<job_id>.pdf`），`ocr_jobs.result_key` 记之、`status=done`，**不算 book_hash、不写 books/files**。客户端轮询到 done → 下载临时文件 → 喂回 `importBook` 重算 partialMD5(新文件)=新 hash、上传正式 key、create book、写 books/files（复用现有逻辑）→ 删临时文件 + 本地占位。规避 worker 复刻 `partialMD5`（采样块 MD5 + JS 负位移语义的跨语言坑，`src/utils/md5.ts:11-30`）。代价：一次额外的客户端下载→上传往返（分钟级后台任务，可接受）。

## Requirements

**客户端：检测 + 占位**

- 导入 PDF 时轻量检测「是否可检索」：前 N 页 `getTextContent()` 字符量低于阈值 → 判为扫描件（pdf.js / `src/libs/document.ts`）。
- 已有文本层的 PDF：跳过 OCR，直接走现有正常入库路径，不进队列、不占位。
- 扫描件：本地建「处理中」占位（不可读），上传原文件并经 `/api/storage/upload` 入 `ocr_jobs` 队列。
- 占位状态在客户端离线/重启后保持，上线后继续轮询 `ocr_jobs`。
- 轮询到 `done` → 下载新文件 → 以新文件 hash 正式入库可读 → 清理占位与原扫描件。
- 轮询到 `failed`（已耗尽重试）→ 降级以原扫描件入库可读（不可检索），标 `ocrStatus=failed`。

**服务端：OCR worker（新建容器，挂入既有 docker 后端栈）**

- 轮询 `ocr_jobs` 表领取任务；取文件前确认已落桶，未落则重试/退避。
- `ocrmypdf` + `tesseract`（`chi_sim` + `eng`）加隐藏文本层，**页面与页码不变**，另存为新文件（不覆盖原文件）。
- best-effort 解析印刷目录页生成文章级 outline（PyMuPDF / `refer/pdf_outline`），写入新文件；处理页码偏移。
- 上传新文件到 MinIO（新 hash → 新 key）；状态机 `pending → processing → done | failed`；失败重试默认 3 次。
- 与既有管理端→用户端字节回源通道（`download.ts:166` `processFileKeys` + admin-stream 哨兵）保持兼容/可复用。

**数据**

- 新建 `ocr_jobs` 表：关联键用 `book_hash`（原扫描件文件 hash，与 files/books 键一致、`upload.ts` 直接透传 `bookHash`、同文件天然去重，MVP 不需要 metaHash）；另含 `user_id`(text)、`src_key`、`status`(pending/processing/done/failed)、`attempts`、`result_key`/`result_hash`、`has_toc`、`error`、`created_at`/`updated_at`。落地约束见 [`research/pr1-db-landing.md`](research/pr1-db-landing.md)：migration `013_add_ocr_jobs.sql` + `compose.yaml` 挂载行 + 末尾 `NOTIFY pgrst,'reload schema'`；`user_id` 为 text、service-role-only（以 migration 012 为准，勿信 `schema.sql`）。
- `books` 表新增 `ocr_status`（none/processing/done/failed）。加字段需跑 migration 并刷 PostgREST schema cache（既有踩坑：`Could not find the 'X' column ... in the schema cache`）。

## Acceptance Criteria

- [ ] 上传扫描件 PDF：本地显示「处理中」占位（不可读），不污染正常可读库。
- [ ] worker 自动处理：产出带文本层的新 PDF（不覆盖原文件），页数与页码不变。
- [ ] 处理完成后客户端以新文件正式入库可读，正文关键词可搜索、可划词。
- [ ] 已可检索的 PDF（本身有文本层）跳过 OCR，正常入库，不进队列。
- [ ] 印刷目录页可解析时，新 PDF 含一级栏目 + 二级文章书签，书签目标页与目录页一致（`verify_toc_alignment` 校验）。
- [ ] 目录解析失败时仍可检索入库，`hasToc=false`，不阻塞。
- [ ] OCR 重试耗尽后降级：原扫描件入库可读（不可检索），`ocrStatus=failed`，可手动重试。
- [ ] 同一扫描件重复上传被 `metaHash` 去重，不产生重复占位/任务。
- [ ] 客户端离线/重启后占位保持，上线后继续处理完成切换。

## Definition of Done

- 单元/集成测试覆盖：扫描件判定、占位生命周期、状态机流转、目录页码偏移校验、失败降级。
- `pnpm test` / `pnpm lint`（Biome + tsgo）通过。
- worker 容器编排与 migration 文档化；rollout/rollback 说明（含 schema cache 刷新）。

## Technical Approach

- **客户端**：`packages/foliate-js/pdf.js`（文本层探测）、`src/libs/document.ts` + `src/services/bookService.ts`（扫描件判定、占位条目、轮询切换/降级）。占位与正常 book 用 `metaHash` 关联。
- **入队**：`src/pages/api/storage/upload.ts` 在 insert `files` 行旁顺手 insert `ocr_jobs`（仅当客户端标记为扫描件）。
- **worker**：Python 镜像（ocrmypdf + tesseract chi_sim/eng + PyMuPDF），轮询 `ocr_jobs`，与 Postgres + MinIO(`readest-files`) 交互；OCR 为分钟级 CPU 密集任务，需并发上限 + 单任务超时。
- **目录解析**：实现阶段需单独一轮 research——印刷目录页定位策略、目录条目结构化解析、目录标注页码 ↔ PDF 物理页码偏移推断、`verify_toc_alignment` 校验闭环。

## Decision (ADR-lite)

**Context**：self-host Supabase 极简（MinIO 直连、无 storage-api/pg_net/pg_cron/edge-functions/realtime）；`hash=文件指纹=books 主键=桶 key` 三位一体绑死，换文件即换主键；同步为 ~5s 增量轮询 + last-write-wins。

**Decision**：服务端 OCR worker 由应用层 `ocr_jobs` 入队驱动；扫描件先占位、处理完才以新文件转正入库；目录由解析印刷目录页 best-effort 生成；OCR 失败降级保书、目录失败降级保检索。

**Consequences**：

- 优点：最省后端改造（不动 db 启动配置/不引中间件）；规避 hash 主键迁移的高风险路径；不丢书。
- 代价：扫描件入库有分钟级延迟（处理完才可见）；目录解析准确率受 OCR 质量与版式影响，为 best-effort；worker 为新增运维面。
- 风险：upload.ts 入队点先于落桶（需确认/重试）；目录页码偏移推断不稳（需校验兜底）；占位/转正切换的多端一致性（last-write-wins 下的传播）。

## Out of Scope（留后续单独立项）

- 存量库内旧扫描件后补 OCR（手动触发"使可检索"）。
- 用户主动「重新 OCR / 重做目录」入口（除失败后的手动重试外）。
- 启发式抽正文标题生成目录（本期目录仅走"解析印刷目录页"）。
- 客户端 WASM OCR、桌面端原生 OCR。
- 非 PDF 格式的可检索化；重排页面 / 新增可见目录页。

## Open Questions（实现阶段定，非阻塞）

1. 扫描件判定阈值（前 N 页、字符量阈值、混合页处理）。
2. 目录页定位策略（固定启发式 vs 扫描全书找"目录/contents"页）与页码偏移推断算法。
3. worker 并发上限、单任务超时、重试退避具体数值。
4. 加密/损坏 PDF 的处理。
5. 原扫描件文件是否保留备份（默认转正后清理以省存储）。

## Research References

- [`research/sync-mechanism.md`](research/sync-mechanism.md) — 客户端↔Supabase 同步机制、books 表 schema、文件 key 规则、换文件先例。
- [`research/trigger-options.md`](research/trigger-options.md) — self-host Supabase 实际组件清单与可行触发方案。

## Architecture Findings（研究结论）

**hash 三位一体绑定（核心约束）**

- `book.hash` = 文件内容 `partialMD5`（`bookService.ts:320`），既是 `books` 主键 `(user_id, book_hash)`（`docker/volumes/db/init/schema.sql:4-25`），又嵌进桶 key `<userNo>/Readest/Books/<book_hash>/<title>.<ext>`（`utils/book.ts:19-28`）。换文件 → hash 变 → 主键变 + key 变。`books` 表**无独立文件引用列**。稳定锚点 = `metaHash`（仅元数据指纹，`utils/book.ts:319`）。

**同步与传播**

- 上传：`uploadBook`（`cloudService.ts:144`）→ `uploadFile`（`libs/storage.ts:42`）→ `/api/storage/upload` 预签名直传；同时 insert `files` 行。
- 元数据：`/sync`（`pages/api/sync.ts`）双向，last-write-wins（比 `updated_at`/`deleted_at`，`sync.ts:262-278`），~5s 增量轮询，无 realtime。
- ⚠ server→client **不会自动重下已存在本地文件**（`downloadBook` 默认 `if(!exists)`）；切换需触发 `redownload` 或因 hash/key 变化自然重下。

**触发现实（self-host 极简栈）**

- `docker/compose.yaml` 仅 7 服务：db / kong / auth / rest(postgrest) / minio / minio-setup / client。无 storage-api / pg_net / pg_cron / edge-functions / realtime。
- 对象存储 MinIO 直连（AWS S3 SDK，`src/utils/s3.ts`），无 `supabase.storage` 调用。
- 最自然入队点：`/api/storage/upload`（`src/pages/api/storage/upload.ts:74-90`）。

## Technical Notes

- OCR：`ocrmypdf` + `tesseract`（`chi_sim` + `eng`）写隐藏文本层。
- Outline 检测/写入/校验：`PyMuPDF`，参考 `refer/pdf_outline/pdf_outline.py`（`set_pdf_toc` / `shift_toc` / `verify_toc_alignment`，另存走 `output_path` 分支）。
- worker 容器挂进既有 docker 后端栈，与 Supabase Postgres + MinIO(`readest-files`) 交互。

## Implementation Plan（小步 PR）

- **PR1（地基，零用户可见行为变更）**：`ocr_jobs` 表 migration（含 schema cache 刷新）+ 扫描件判定纯函数（前 N 页文本层探测，+ 单测）+ `upload.ts` 入队能力（参数化，默认不触发）。不改导入行为、不含占位 UI。
- **PR2a（客户端编排）**：`importBook` 给占位打 tag（新增 `Book.ocrStatus`）+ `page.tsx` `importBooks` 分叉（占位不 sync/不可读 + 强制 `needsOcr` 上传 + 入队）+ 占位卡片 UI（复用 radial-progress/corner-badge，门控 `BookshelfItem` 点击）+ `getNewBooks` 过滤排除占位。单元/UI 可验，端到端需 PR2b/c。
- **PR2b（OCR worker 容器）**：`docker/compose.yaml` 加 Python worker（`python:3.12-slim` + ocrmypdf+tesseract chi_sim/eng）；直连 `db:5432`（`FOR UPDATE SKIP LOCKED` 幂等领取）、MinIO(`minio:9000`) 取/传、`ocrmypdf --skip-text -l chi_sim+eng` 加文本层、传**临时 result_key**（不算 hash/不写 books）、状态机重试 3 次后 failed。可独立验证（手动塞 job）。
- **PR2c（客户端转正/降级）**：新 `/api/ocr/status`（service-role 读、强制 `userNo`）+ `useOcrJobsPolling`（仅有 processing 占位时激活）+ `done` 下载临时文件喂回 `importBook` 转正 / `failed` 原地降级（占位文件即原扫描件，抬门+放行 sync）+ 清理临时文件与占位。端到端打通。
- **PR3（目录）**：印刷目录页解析生成文章级 outline + 页码偏移校验（先一轮 research）。
- 测试与文档贯穿各 PR。
