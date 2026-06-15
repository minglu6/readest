# 用户上传 PDF 自动 OCR 可检索化

## Goal

用户上传**扫描件 PDF**（无文本层、无法检索）后，由**服务端 OCR 队列**异步生成一份带隐藏文本层的**可检索新文件**，库内该书最终切换指向新文件，从而支持正文搜索与划词笔记。目录（outline/TOC）本期**仅检测并标记**，不强求自动生成。

## Decisions（已与用户对齐，不再重议）

1. **执行位置 = 服务端处理队列**。OCR 不在客户端 WASM、也不在桌面端 Tauri 原生执行；统一由后端 worker 处理，全平台（web/desktop/mobile）一致受益。
2. **范围 = 仅 OCR 可检索，目录不强求自动**。扫描件无文本层无法启发式抽标题；本期只检测"有无目录"并打标记，自动生成目录留作后续单独立项。
3. **OCR 另存新文件，不做 in-place 覆盖**。worker 产出独立的可检索 PDF（即 `refer/pdf_outline` 里"给 `output_path` 就另存"的策略），库内书籍引用切换到新文件；原文件在切换完成后可清理。

## What I already know（现状调研，附定位）

**导入管线（纯客户端、本地优先）**

- 入口：`src/app/library/page.tsx` `importBooks()`（约 :622-709）→ `src/services/appService.ts` `importBook()`（:257-276）→ `src/services/bookService.ts` `importBook()`（:254-474）。
- 文件先落客户端本地（IndexedDB / AppFileSystem），再同步推送到 Supabase 存储桶 `readest-files`。

**PDF 加载与检测**

- Loader：`packages/foliate-js/pdf.js`（基于 Mozilla pdf.js）。`src/libs/document.ts:250` 调 `makePDF()`。
- **有无目录：已可检测**。`pdf.getOutline()`（pdf.js 约 :396）返回 `null` 即无 outline，`book.toc` 为 `null`。
- **能否检索：未检测**。代码直接尝试抽文本，从不判断文本层是否存在。需新增（思路：前 N 页 `getTextContent()` 字符量低于阈值 → 判为扫描件）。
- **OCR：全平台零基础**。`src/`、`src-tauri/` 无任何 ocr/tesseract/mupdf/pdfium 引用；Cargo.toml 无相关 crate；`src/app/api` 无 PDF 处理路由。

**去重 / hash**

- `bookService.ts:320-355` 用 `partialMD5` 算 `metaHash` 去重。⚠ OCR 后文件内容变 → hash 变 → 默认会被当成另一本新书。

**后端拓扑**

- 用户端栈：`docker/compose.yaml` 起 Supabase（Kong :8000）+ MinIO（:9000，`readest-files` 桶）+ Postgres。
- 管理端栈：`infra/admin/docker-compose.yml`，独立 PG（:5433）+ MinIO（:9100）。
- 已有 docker 后端栈，可挂新的 OCR worker 容器。

## Requirements

**客户端检测**

- 导入 PDF 时轻量检测「是否可检索」（文本层探测）与「是否有目录」（复用 `getOutline()`）。
- 将检测结果写入书籍元数据：`searchable` / `hasToc` / `ocrStatus`。
- 扫描件入库后即可阅读（持有原文件），标记 `ocrStatus=pending`；UI 提示"正在使 PDF 可检索"。

**服务端 OCR worker（新建容器）**

- 监听待处理任务 → 从 `readest-files` 取原文件 → `ocrmypdf` + `tesseract`（含 `chi_sim` 中文包）加隐藏文本层，页面与页码不变 → **另存为新文件**回写桶。
- 处理状态机：`pending → processing → done | failed`；失败可重试，原文件保持可读不受影响。
- 复用 `refer/pdf_outline` 的 PyMuPDF 逻辑做 outline 检测（及未来写入）。

**回写与同步**

- 用稳定标识（原始 hash 或 bookId）把 OCR 新文件关联回原书，**不得**被去重逻辑当成新书。
- OCR 完成后，库内该书引用切换到新文件；客户端下次同步拿到可检索版本；原文件可清理。

**目录**

- 本期仅检测并标记 `hasToc=false`，UI 可提示"此 PDF 无目录"。不自动生成。

## Acceptance Criteria

- [ ] 上传扫描件 PDF：导入即可阅读，且被标记为 `searchable=false / ocrStatus=pending`。
- [ ] 服务端 worker 自动处理该文件，产出**新的**可检索 PDF（不覆盖原文件），页数与页码不变。
- [ ] 处理完成后，库内该书引用指向新文件，正文关键词可搜索、可划词。
- [ ] 同一本书不会因 OCR 后 hash 变化而在库内重复出现。
- [ ] 已可检索的 PDF（本身有文本层）跳过 OCR，不进队列。
- [ ] 无目录的 PDF 被正确标记 `hasToc=false`。
- [ ] worker 失败时原文件仍可正常阅读，状态置 `failed` 且可重试。

## Out of Scope

- 自动生成目录/书签（扫描件标题抽取、印刷目录页解析）——后续单独立项。
- 客户端 WASM OCR、桌面端原生 OCR。
- 重排页面或新增可见目录页。
- 非 PDF 格式的可检索化。

## Open Questions（brainstorm / research 阶段定）

1. **触发机制**：Supabase Storage webhook / DB trigger / 客户端导入时显式调后端 API 入队 —— 三选一。
2. **队列实现**：worker 轮询 `ocr_jobs` 表 vs 引入消息队列。
3. **数据模型**：`ocr_jobs` 表 + `books` 表新增 `searchable` / `ocr_status` / `ocr_file_ref` 字段；migration 需刷 PostgREST schema cache（既有踩坑：`Could not find the 'X' column ... in the schema cache`）。
4. **文件引用切换契约**：客户端如何识别"同一本书的 OCR 升级版"并替换本地文件指针，与现有同步/去重逻辑如何协同。
5. **worker 镜像与资源**：Python 基础镜像 + ocrmypdf/tesseract/语言包；OCR 为分钟级 CPU 密集任务，并发与超时策略。
6. **原文件留存**：切换后立即清理 vs 保留备份（默认清理以省存储，待确认）。

## Technical Notes

- OCR：`ocrmypdf` + `tesseract`（`chi_sim` + `eng`）写隐藏文本层。
- Outline 检测/写入：`PyMuPDF`（参考 `refer/pdf_outline/pdf_outline.py`：`set_pdf_toc` / `verify_toc_alignment`，另存走 `output_path` 分支）。
- worker 容器挂进既有 docker 后端栈，与 Supabase Postgres + MinIO(`readest-files`) 交互。
- 客户端检测改动点：`packages/foliate-js/pdf.js`（文本层探测）、`src/libs/document.ts` 与 `src/services/bookService.ts`（元数据落库）。
