# Research: PR1 客户端「扫描件判定」落点 — 文本层探测 + 能力信号暴露到 book metadata

- **Query**: 深挖文本层探测纯函数 + 信号暴露到 book metadata 的落点（file:line + 函数签名草案）
- **Scope**: internal
- **Date**: 2026-06-15

> 路径说明：本文所有相对路径以 `apps/readest-app/` 为根，除非以 `packages/` 开头。

---

## TL;DR（落点结论）

| 关注点                  | 落点                                                                           | 行号                                            |
| ----------------------- | ------------------------------------------------------------------------------ | ----------------------------------------------- |
| 文本层探测最佳位置      | `makePDF` 内部（已持有 `pdf` 实例、`getPage`、numPages），暴露字段而非外部重开 | `packages/foliate-js/pdf.js:355-526`            |
| 探测调用的 API          | `page.getTextContent()`（已用作 fallback）                                     | `packages/foliate-js/pdf.js:471`                |
| 能力信号挂在哪个结构    | `BookMetadata`（type 扩展）+ `makePDF` 写入 `book.metadata`                    | `src/libs/document.ts:50-76` / `pdf.js:380-394` |
| `hasToc` 现成来源       | `book.toc` 已计算，null = 无目录                                               | `pdf.js:396-397`                                |
| importBook 落库点       | `book.metadata = loadedBook.metadata`（整体透传）                              | `src/services/bookService.ts:366`               |
| metadata 是否可自由扩展 | 是。`JSON.stringify` 进 DB / `JSON.parse` 出 DB，自由 jsonb 式                 | `src/utils/transform.ts:105` / `:153`           |
| metaHash 是否被污染     | 否。`getMetadataHashInfo` 只读 title/author/identifier                         | `src/utils/book.ts:319-327`                     |
| 判定纯函数落点          | 新建 `src/utils/pdf.ts`（utils 目录暂无 pdf 文件）                             | `src/utils/`（见下）                            |
| 单测风格参照            | 纯函数: `metadata-hash-info.test.ts`；真实 PDF: `series-metadata.test.ts`      | 见下                                            |
| 现成扫描件处理          | **无**。关键词全文检索零命中                                                   | —                                               |

---

## 1. 文本层探测点

### 1.1 pdf.js 现有取文本的三处调用（唯一三处）

全仓 `getTextContent` / `streamTextContent` 调用点（grep 确认仅 foliate-js/pdf.js 内，opds.js 的同名是 DOM helper 无关）：

| 行号                             | 上下文                                                                                                                                          | 用途                               |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------- |
| `packages/foliate-js/pdf.js:204` | `render()` 内 `new pdfjsLib.TextLayer({ textContentSource: await page.streamTextContent(), ... })`                                              | 实时渲染时铺文本层（按页、懒触发） |
| `packages/foliate-js/pdf.js:466` | `createDocument()` 内有 canvas 2d 时走 `TextLayer` + `streamTextContent()`                                                                      | 给 CFI/选区/TTS 构造 DOM 文本层    |
| `packages/foliate-js/pdf.js:471` | `createDocument()` 的 fallback（无 canvas 2d，如 jsdom）：`const content = await page.getTextContent()`，遍历 `content.items[].str` 造 `<span>` | 无 canvas 环境下的纯文本提取       |

**关键观察**：`pdf.js:471-478` 的 fallback 分支已经演示了「取一页 `getTextContent()` → 统计 `item.str`」的全部所需 API。探测逻辑与它同形（统计字符量），但**只需统计、不造 DOM**。

```js
// packages/foliate-js/pdf.js:471-478（现有 fallback，可直接复用其取文本姿势）
const content = await page.getTextContent();
for (const item of content.items) {
  if (item.str) {
    const span = doc.createElement('span');
    span.textContent = item.str;
    textLayer.appendChild(span);
  }
}
```

### 1.2 加载时 pdf.js 怎么取文本（懒 vs 急）

- **加载阶段**（`makePDF`，`pdf.js:355-397`）：只做 `getDocument` → `getPage(1)` 拿 viewport → `getMetadata` → `getOutline`。**不取任何页文本**。
- **渲染/构造文档阶段**（`render` / `createDocument`）：才按页 `streamTextContent()`/`getTextContent()`，且受 `MAX_CACHED_PAGES = 8`（`pdf.js:324`）的 LRU 页缓存约束（`getPage` 在 `pdf.js:401-421`）。

→ 因此新增「打开后取前 N 页 `getTextContent()` 统计字符量」是一次**额外的急加载**，需控制 N（建议 N≤3）以免抵消懒加载收益。

### 1.3 探测放内部（makePDF）还是外部（document.ts）— 结论：内部

| 维度                          | makePDF 内部（推荐）                                                   | document.ts 外部独立 pdf 实例                                           |
| ----------------------------- | ---------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| 复用已开实例                  | ✅ 直接用 `pdf` / `getPage` / `pdf.numPages`                           | ❌ 需 `pdfjsLib.getDocument` 重开一次（成本翻倍、二次 range transport） |
| 与现有 metadata 写入同处      | ✅ `book.metadata` 就在 `pdf.js:380` 旁                                | ❌ 还要把信号回传                                                       |
| 与 `book.toc` 同处算 `hasToc` | ✅ `pdf.js:396-397` 已有 `book.toc`                                    | ❌ 信息分散                                                             |
| 纯函数可测性                  | 统计/判定抽成 utils 纯函数（见 §4），pdf.js 只负责「取样并调用纯函数」 | 同                                                                      |

**结论**：探测放 `makePDF` 内部最自然（紧邻 `pdf.js:396` 的 outline 计算之后、`book.sections` 构造 `:422` 之前）。pdf.js 负责「取前 N 页样本」这一 IO 动作，把「样本 → isScanned」的纯计算委托给 `src/utils/pdf.ts`（§4），保持 pdf.js 这个 vendor-flavored 文件薄。

### 1.4 makePDF 返回对象结构（暴露的字段/方法，行号）

`export const makePDF = async file => {...}`，定义 `pdf.js:355`，返回 `book`（`pdf.js:525 return book`）。逐字段：

| 字段/方法                 | 行号             | 形态                                                    | 说明                                                                    |
| ------------------------- | ---------------- | ------------------------------------------------------- | ----------------------------------------------------------------------- |
| `book.rendition`          | `pdf.js:373-376` | `{ layout: 'pre-paginated', viewport: {width,height} }` | 取自第 1 页 viewport                                                    |
| `book.metadata`           | `pdf.js:380-391` | 对象                                                    | dc:\* / info 字段；**扩展能力信号的落点**                               |
| `book.metadata.belongsTo` | `pdf.js:393-394` | `{ series }`                                            | Calibre XMP series（条件写入）                                          |
| `book.toc`                | `pdf.js:396-397` | `Array \| null`                                         | `outline ? map(makeTOCItem) : null` → **null 即无目录（hasToc=false）** |
| `book.sections`           | `pdf.js:422-483` | `Array<{ id, load, createDocument, size }>`             | 每页一个；`createDocument` 在 `:445`，含 §1.1 的取文本 fallback         |
| `book.isExternal`         | `pdf.js:484`     | `uri => boolean`                                        |                                                                         |
| `book.resolveHref`        | `pdf.js:485-494` | `async href => { index }`                               |                                                                         |
| `book.splitTOCHref`       | `pdf.js:495-510` | `async href => [index, null]`                           |                                                                         |
| `book.getTOCFragment`     | `pdf.js:511`     | `doc => doc.documentElement`                            |                                                                         |
| `book.getCover`           | `pdf.js:512`     | `async () => renderPage(page1, true)`                   |                                                                         |
| `book.destroy`            | `pdf.js:513-524` | `() => void`                                            | 清缓存 + `pdf.destroy()`                                                |

> 注意：`makePDF` 返回的对象**不严格等于** `BookDoc`（document.ts:78）。它多了 `isExternal/resolveHref/getTOCFragment/load/destroy/isContentURI` 等 foliate runtime 字段，`open()` 用 `as { book: BookDoc; ... }` 强转（document.ts:281）。所以在 `book.metadata` 上加字段，只需 `BookMetadata`（type 侧）声明即可被 `BookDoc.metadata` 看见。

**内部可用于探测的句柄**（都在 `makePDF` 闭包内）：

- `pdf`（`pdf.js:362` `getDocument(...).promise`）—— `pdf.numPages`、`pdf.getPage(i+1)`
- `getPage(i)`（`pdf.js:401`，带 LRU 缓存，0-based）—— 探测取样建议用它而非 `pdf.getPage` 以复用缓存
- `firstPage`（`pdf.js:371`）—— 第 1 页已加载，探测可零成本复用它做样本之一

---

## 2. BookDoc / 能力信号暴露

### 2.1 相关类型/返回结构（行号）

- `BookMetadata`（type）：`src/libs/document.ts:50-76`。当前字段：title/author/language/editor/publisher/published/description/subject/identifier/isbn/altIdentifier/belongsTo/subtitle/series/seriesIndex/seriesTotal/coverImage\*。**全部可选（除 title/author/language）→ 加可选字段零破坏。**
- `BookDoc`（interface）：`src/libs/document.ts:78-91`。`metadata: BookMetadata`（:79）、`toc?: Array<TOCItem>`（:86）。
- `DocumentLoader.open()`：`src/libs/document.ts:224-282`，返回 `{ book: BookDoc; format: BookFormat }`。PDF 分支在 `:250-253`：`book = await makePDF(this.file)`。
- `BookMetadata` 被 `src/types/book.ts:1` `import { BookMetadata } from '@/libs/document'` 引用，`Book.metadata?: BookMetadata`（book.ts:134）。**单一来源，改一处全链路生效。**

### 2.2 最自然、改动最小的扩展点 — 结论：扩 `BookMetadata`

在 `src/libs/document.ts:50-76` 的 `BookMetadata` 末尾追加（建议成组）：

```ts
// src/libs/document.ts —— BookMetadata 内追加
  // ── PDF capability signals（PR1 扫描件判定）──────────────────
  /** 是否检出文本层（前 N 页采样到可提取文本）。仅 PDF 有意义，其余格式 undefined。 */
  hasTextLayer?: boolean;
  /** 取样页中含可提取文本的页占比 0..1（用于阈值/调参，便于回归）。 */
  textCoverage?: number;
  /** 判定为扫描件/图片型 PDF（hasTextLayer === false 的语义封装；带置信度见下）。 */
  isScanned?: boolean;
  /** 是否有目录大纲（= makePDF 里 book.toc != null），影响导航/判定佐证。 */
  hasToc?: boolean;
```

**为什么挂 `BookMetadata` 而不是 `BookDoc` 顶层**：

1. `BookDoc` 顶层字段不会被 `importBook` 持久化——只有 `loadedBook.metadata` 被整体赋给 `book.metadata`（bookService.ts:366），而 `Book` 顶层不接收 `BookDoc` 其它字段。挂 metadata 才能**免改 importBook 落库逻辑**地跟着进 DB。
2. `Book.metadata` 已是 DB 持久化字段（§3.2），扩展即同步。
3. `metaHash` 不读这些字段（§3.3），不会破坏去重/聚合。

`hasToc` 在 `makePDF` 内是「免费」的（`book.toc` 已算好，`pdf.js:396-397`），只需 `book.metadata.hasToc = book.toc != null`。

---

## 3. importBook 记录点

### 3.1 落库步骤（行号）

`importBook` 主体在 `src/services/bookService.ts`（函数签名 `:255-265`）：

1. `:306` `({ book: loadedBook, format } = await new DocumentLoader(fileobj).open())` —— 拿到 `loadedBook`（= makePDF 的 `book`，含已写好的能力信号）。
2. `:311-315` 规范化 ISBN / 回填 title。
3. `:322` `const metaHash = getMetadataHash(loadedBook.metadata)` —— **在能力信号写入之前？否**：信号已在 makePDF 阶段写好，这里读 metadata 算 hash，但 `getMetadataHash` 不读新字段（§3.3），安全。
4. `:358-384` 构造 `const book: Book = { ... metadata: loadedBook.metadata, ... }`，关键行 **`:366 metadata: loadedBook.metadata`** —— 整体透传，能力信号**自动随之落到 `book.metadata`，无需改这里**。
5. 重导入路径：`:404` 与 `:415` `existingBook.metadata = book.metadata`（metaHash 命中 / 同文件 hash 两分支都整体覆盖 metadata）→ 信号也会被刷新。

**结论**：只要信号在 `makePDF`（或 `open()` 后、:366 之前的某处）写进 `loadedBook.metadata`，importBook **零改动**即可落库。若选择不在 pdf.js 内写、而在 service 层写，最迟须在 `bookService.ts:366` 之前给 `loadedBook.metadata` 赋值。

### 3.2 Book / BookMetadata 在 types/book.ts 的结构与扩展点

- `Book` interface：`src/types/book.ts:67-135`；`metadata?: BookMetadata`（**:134**）。
- `BookMetadata` 不在 book.ts 定义，而是 `import` 自 document.ts（book.ts:1）。→ **扩展只改 document.ts:50-76 一处。**

### 3.3 book.metadata 是否「自由扩展的 jsonb 式字段」 — 是

DB 往返完全 JSON 序列化，无字段白名单：

```ts
// src/utils/transform.ts:105（toDB）
metadata: metadata ? sanitizeString(JSON.stringify(metadata)) : null,
// src/utils/transform.ts:153（fromDB）
metadata: metadata ? JSON.parse(metadata) : null,
```

- 新字段进 `JSON.stringify` → 落 `books.metadata` 列；`JSON.parse` 原样取回。**survives round-trip**。
- `metaHash` 不受影响：`getMetadataHashInfo`（`src/utils/book.ts:319-327`）只读 `metadata.title` / `metadata.author` / `metadata.altIdentifier||identifier`，`hashSource = title|authors|identifiers`（:325）。新增能力信号**不参与 hash**，不会引起重复书去重/聚合行为变化。
- 本地持久化（IndexedDB / libraryStore）同样整体存 `Book` 对象，metadata 随之保存。

> 注意 `sanitizeString` 会作用于整段 JSON 字符串（transform.ts:105）。布尔/数字字段序列化为 `"true"`/`"0.33"` 等纯 ASCII，不受 sanitize 影响；无需担心。

---

## 4. 判定纯函数落点 + 签名草案

### 4.1 落点：新建 `src/utils/pdf.ts`

- `src/utils/` 现**无** pdf/document 相关文件（仅 `book.ts`、`ttsMetadata.ts` 等）。`grep` 确认 `src/utils/` 目录下无 pdf.ts。
- 既有惯例：纯计算放 `src/utils/*.ts`，对应单测 `src/__tests__/utils/*.test.ts`（如 `book.ts` ↔ `metadata-hash-info.test.ts`）。
- 建议新建 `src/utils/pdf.ts`，只放**不依赖 pdfjs 运行时**的纯函数（输入已是「页文本样本/字符统计」），由 pdf.js 在取样后调用。这样单测无需起 pdfjs worker，可像 `metadata-hash-info.test.ts` 一样纯输入输出。

### 4.2 函数签名草案

```ts
// src/utils/pdf.ts

/** 单页文本采样结果（由 pdf.js 侧调用 page.getTextContent() 后归约得到）。 */
export interface PageTextSample {
  /** 0-based 页索引。 */
  pageIndex: number;
  /** 该页 content.items[].str 拼接后的可见字符数（建议去空白后计数）。 */
  charCount: number;
  /** 可选：该页 getTextContent().items 条目数，用于区分「少量水印文字」噪声。 */
  itemCount?: number;
}

/** 判定阈值（给默认值，便于调参与回归）。 */
export interface ScanDetectOptions {
  /** 取样页数 N，默认 3。 */
  samplePages?: number;
  /** 单页判「有文本」的最小字符数，默认 16。 */
  minCharsPerPage?: number;
  /** 整体判「有文本层」的最小覆盖率(含文本页/取样页)，默认 0.34（≈3 取 1）。 */
  minCoverage?: number;
}

export interface ScanDetectResult {
  /** true = 扫描件/图片型 PDF（无可用文本层）。 */
  isScanned: boolean;
  /** 是否检出文本层（= !isScanned 的正向表达）。 */
  hasTextLayer: boolean;
  /** 含文本页 / 取样页，0..1。 */
  textCoverage: number;
  /** 判定置信度 0..1（取样越多、信号越极端越高；样本不足时偏低）。 */
  confidence: number;
}

/**
 * 纯函数：由「每页字符统计样本」判定是否扫描件。
 * 不触碰 pdfjs；pdf.js 侧负责取样（前 N 页 getTextContent → PageTextSample[]）后调用本函数。
 */
export function detectScannedFromSamples(
  samples: PageTextSample[],
  options?: ScanDetectOptions,
): ScanDetectResult;

/**
 * 可选便捷归约：把单页 pdfjs getTextContent() 的 items 折叠成 PageTextSample。
 * 仅做字符串拼接/计数，无 pdfjs 类型依赖（items 收窄为 { str?: string }[]）。
 */
export function summarizePageText(
  pageIndex: number,
  items: ReadonlyArray<{ str?: string }>,
): PageTextSample;
```

调用形态（pdf.js 内，§1.3）大致：

```js
// packages/foliate-js/pdf.js —— 紧接 book.toc 计算之后（约 :397 后）
const n = Math.min(3, pdf.numPages);
const samples = [];
for (let i = 0; i < n; i++) {
  const content = await (await getPage(i)).getTextContent();
  const charCount = content.items.reduce((s, it) => s + (it.str?.trim().length || 0), 0);
  samples.push({ pageIndex: i, charCount, itemCount: content.items.length });
}
const det = detectScannedFromSamples(samples); // import 自 utils/pdf（见下「注意」）
Object.assign(book.metadata, {
  hasTextLayer: det.hasTextLayer,
  isScanned: det.isScanned,
  textCoverage: det.textCoverage,
  hasToc: book.toc != null,
});
```

> **注意（跨包 import 边界）**：pdf.js 在 `packages/foliate-js/`，`@/utils/pdf` 在 `apps/readest-app/src/`。foliate-js 作为 vendored 包通常不直接 import app 的 `@/` 别名。两个可行方案，留给实现决策：
> (a) 判定纯函数仍放 `apps/readest-app/src/utils/pdf.ts`，但**调用点放 app 侧**——即 `makePDF` 只在 `book.metadata` 暴露原始 `pageTextSamples`（或干脆暴露一个 `probeText()` 方法），由 `DocumentLoader.open()`（document.ts:250-253，PDF 分支）取样后调 `detectScannedFromSamples` 写回 `book.metadata`。这样纯函数留在 app/可单测，pdf.js 不依赖 `@/`。
> (b) 把判定逻辑直接内联进 pdf.js（无外部 import），牺牲独立单测（只能走真实 PDF fixture 测，见 §5.2）。
> **推荐 (a)**：纯函数可用 `metadata-hash-info.test.ts` 同款纯输入单测；document.ts 侧做 IO 取样。落点改为：探测取样在 `makePDF`（暴露 `probeText`/samples），判定+写 metadata 在 `document.ts` open() 的 PDF 分支（:250-253 之后）。

---

## 5. 现有单测风格（照搬模板）

### 5.1 纯函数单测模板（首选，给 `detectScannedFromSamples`）

`src/__tests__/utils/metadata-hash-info.test.ts:1-52`（对应 `src/utils/book.ts`）——最贴近 §4 需求：

- 顶部 `import { describe, it, expect } from 'vitest';`（:1）
- `import { getMetadataHash, getMetadataHashInfo } from '@/utils/book';`（:2）+ type import（:3）
- 纯 `describe/it` + 直接构造输入对象、断言输出（:5-52），无 mock、无 fixture、无 pdfjs。
- 覆盖：典型值、边界（缺字段 → undefined，:48-51）、变体输入（:36-46）。

→ 新建 `src/__tests__/utils/pdf.test.ts`，照此结构：构造 `PageTextSample[]`（全空=扫描件 / 全满=有文本层 / 半数 → 覆盖率边界 / 空数组 → confidence 低），断言 `ScanDetectResult`。

### 5.2 真实 PDF 集成测模板（给「end-to-end 信号落到 book.metadata」）

两个等价模板，都通过 `DocumentLoader.open()` 真实加载 PDF fixture：

- `src/__tests__/document/series-metadata.test.ts:1-57`：
  - `loadFixture(filename, mime, expectedFormat)` helper（:11-23）：`readFileSync` → `new File(...)` → `new DocumentLoader(file).open()` → 返回 `result.book`。
  - `beforeAll`（:35-45）里 `await import('foliate-js/pdf.js')` 后设 `pdfjsLib.GlobalWorkerOptions.workerSrc` 指向 `public/vendor/pdfjs/pdf.worker.min.mjs`（`vendorDir`，:9），超时 `30_000`。
  - 断言 `book.metadata.*`（:47-56）。→ **直接照搬：断言 `book.metadata.hasTextLayer` / `isScanned` / `hasToc`。**
- `src/__tests__/document/pdf-cfi.test.ts:1-51`：同款 worker 设置（:33-51），并演示 jsdom 下 `createDocument()` 走 `getTextContent()` fallback（注释 :18-21）——说明 jsdom 环境**可以**跑 `getTextContent()`（这正是探测所需），无需真实 canvas。
- `src/__tests__/libs/document.test.ts:1-50`：`DocumentLoader.open()` 的 EPUB 用例，演示 `vi.mock('foliate-js/paginator.js', ...)`（:23）与 CSS polyfill（:6-10），fixture 通过 `loadFixtureBytes`（:25-28）。

### 5.3 可用 PDF fixtures（已在仓库）

`src/__tests__/fixtures/data/`：

- `sample-alice.pdf`（711KB，pdf-cfi 用）—— 含文本层（正向：`hasTextLayer=true`）
- `sample-metadata.pdf`（76KB，series-metadata 用）—— 含文本层 + XMP
- `sample-paper.pdf`（90KB）—— 学术 paper，文本密集，正向样本

> **缺口**：仓库**无扫描件/图片型 PDF fixture**（负向：`isScanned=true`）。`detectScannedFromSamples` 纯函数可纯输入覆盖负向；但若要 end-to-end 验证「真实扫描件 → isScanned=true」，需新增一个图片型 PDF fixture（实现期补）。

---

## 6. 现有「扫描件 / 图片型 PDF / 无文本层 / image-only」处理 — 无可复用

全文关键词检索 `scanned|image-only|imageonly|no text layer|hasTextLayer|isScanned|textCoverage|ocr|searchable`（范围 `apps/readest-app/src` + `packages/foliate-js`，排除 node_modules）：

- **零相关命中**。匹配项全为误命中：`docRelocateHandler`/`startDocRef`（含 `doc`+`re`）、`getSearchableText`（命令面板搜索）、字典 fixture 里的 `hypocrite`/`procrastination` 等单词。
- pdf.js 内**没有**任何基于「页是否有文本」的分支逻辑；`createDocument` 的 canvas-fallback（`pdf.js:463-479`）是按**运行环境是否有 canvas 2d**分流，与「PDF 本身有无文本层」无关。
- 结论：扫描件判定是**全新能力**，无既有实现可复用；但取文本的 API 姿势可直接照抄 `pdf.js:471-478`。

---

## Caveats / 待实现决策

1. **跨包 import 边界**（§4.2 注意框）：pdf.js（packages/）不宜 import app 的 `@/utils/pdf`。推荐方案 (a)：取样在 `makePDF` 暴露、判定+写 metadata 在 `document.ts` open() PDF 分支（:250-253 后）。这会让「落点」从纯 pdf.js 变成「pdf.js 取样 + document.ts 判定写入」两段——需实现期拍板。
2. **急加载成本**：探测会在 import 时额外取前 N 页文本（N≤3 建议），抵消部分懒加载。`getPage` LRU=8（pdf.js:324、:401-421）下取前 3 页不会触发淘汰；`firstPage`（:371）可复用为样本 0。
3. **扫描件负向 fixture 缺失**（§5.3）：end-to-end 负向用例需新增图片型 PDF；纯函数单测不受影响。
4. **`isScanned` 与 `hasTextLayer` 语义冗余**：二者互为反；是否两个都存到 metadata、还是只存一个 + `textCoverage`，留给实现。本文按「都存，便于查询/调参」给草案。
5. 未追：信号在 UI（reader/library）如何消费、是否触发 OCR 流程——超出 PR1「探测 + 暴露」范围。
