# Admin Books List Page (SGTP Table Layout)

## Goal

按 SGTP `tables.md` + `page-patterns.md` 规范，在 `apps/readest-admin` 实现第一个真实业务页面 —— **企业资料库书目列表页**。

这是 P1-3 Admin Web UI 的第一道里程碑：把 P0-2 已经在跑的 `GET /api/admin/books` 数据，按 SGTP 表格规范的 4 区结构（筛选区 / 操作区 / 表格区 / 分页区）渲染出来，并产出可复用的 Table / Pagination / StatusTag 原子组件，为后续详情页 / 编辑页 / 抽屉等 P1-x 任务复用。

## What I already know

### 来自代码勘察

- `apps/readest-admin/src/app/api/admin/books/route.ts` 已存在 GET，返回 `BookWithMetadata[]` 全量，无 pagination meta
- `apps/readest-admin/src/libs/auth.ts` 已暴露 `filterBooksForUser` / `bookVisibleToUser`，**当前 admin API GET 是否走过滤要确认**
- `apps/readest-admin/src/components/Button.tsx` 是目前唯一原子组件
- SGTP §8 (`tables.md`) + §11 (`page-patterns.md`) + §8.8 status tags（5 种状态色）+ `tokens.md` 已沉淀

### 来自规范要点

- 表格 4 区：filter / action / table / pagination
- 表头 44px / bg `#F2F3F7` / 文字 `#5D6879` 14px
- 单行 54px / 默认 bg `#FFFFFF` / hover `#F9F9FB` / 文字 `#353D50` 14px / 单元格最多 3 行 `...` 截断
- 操作列右固定，顺序固定 detail → edit → copy → delete
- 默认分页 10 条 / 右下角固定 / 支持跳转
- 状态标签 24px 高 / 5 种状态色
- **不支持排序、不支持表头筛选**（§8.9 暂不定义）

## Assumptions (validate during brainstorm)

- 列表页路由：`apps/readest-admin/src/app/books/page.tsx`
- 鉴权：复用现有 `X-Mock-User` mock auth（admin 视角看全部）
- API 不扩展（不加 pagination / search 参数）→ 前端分页 + 前端按标题搜索
- 操作列暂仅做"占位 + 跳详情链接"，详情/编辑/删除 page 留给后续任务
- 新原子组件：Table / TableColumn type / Pagination / StatusTag / 可能的 Input（搜索框）

## Open Questions

（全部收敛，见 Decision）

## Requirements

### MVP 必做

**Part 1 — 新建原子组件**（`apps/readest-admin/src/components/`）

- `Input.tsx` —— SGTP §9.1（中尺寸 32px / 圆角 6px / 1px 边框 / 7 态色规则 / box-shadow `0px 0px 0px 3px #FFF1E5` 唤醒/输入态）
- `Table.tsx` —— 泛型 `Table<T>`：`columns: ColumnDef<T>[]` + `dataSource: T[]` + `rowKey: keyof T | (row: T) => string`；遵循 SGTP §8.2-8.4（表头 44px / 行 54px / 颜色 / 对齐规则 / 单元格最多 3 行 `...` 截断）；操作列右固定
- `Pagination.tsx` —— SGTP §8.7：右下固定 / 默认 pageSize=10 / 跳页输入；props `{ current, total, pageSize, onChange(next), onJump(page) }`
- `StatusTag.tsx` —— SGTP §8.8：5 个 variant（waiting / processing / success / error / cancelled）；本任务备好不用
- `SecrecyBadge.tsx` —— **本任务新增**，用 SGTP §3.1 功能色映射密级 4 级：
  - 公开 (0) → `success` `#47B881`
  - 一般 (1) → `default` `#999999`
  - 重要 (2) → `warning` `#FFAD0D`
  - 核心 (3) → `error` `#F64C4C`
- `IconButton.tsx` —— SGTP §6.4 表格操作图标按钮（默认 24x24 / hover 显示 32x32 `#FFF1E5` 背景 + 6px 圆角 + tooltip）

**Part 2 — 业务术语沉淀**

- 新建 `apps/readest-admin/src/libs/business.ts`：
  ```ts
  export const SECRECY_LEVELS = [
    { value: 0, label: '公开', en: 'public' },
    { value: 1, label: '一般', en: 'general' },
    { value: 2, label: '重要', en: 'important' },
    { value: 3, label: '核心', en: 'core' },
  ] as const;
  export type SecrecyLevel = (typeof SECRECY_LEVELS)[number]['value'];
  ```
  **单一可信源**：列表页、SecrecyBadge、未来上传表单、详情页、过滤器都从这里 import
- 新建 `.trellis/spec/readest-admin/business-glossary.md`：业务术语表，本次填密级 4 级。声明此 spec 是 admin **业务 enum 单一可信源**（后续部门/角色/分类 enum 加进来）

**Part 3 — 列表页 `apps/readest-admin/src/app/books/page.tsx`**

按 SGTP 4 区结构布局（**Q1=B**）：

1. **筛选区**：标题搜索 Input（**Q4=A** 前端模糊） + Reset 按钮 + 占位"高级筛选"按钮 disabled
2. **操作区**：右对齐 "新增" 主按钮 disabled（点击 alert "P1-x 待实现"）+ 占位"导入" "导出" 描边按钮 disabled
3. **表格区**：
   - 列：标题 / 作者 / 格式 / 大小（fileSize 转 KB/MB） / 部门（departments[]）/ 密级（`<SecrecyBadge>`）/ 上传时间（uploadedAt 本地化）/ 操作
   - 操作列（**Q2=C**）：
     - 下载图标 → `<a href="/opds/v1/books/[id]/file">` 真链接
     - 详情图标 → `<Link href="/books/[id]">` 跳到占位详情页
   - 用 `Table<BookWithMetadata>` + `columns: ColumnDef<BookWithMetadata>[]`（**Q5=C** Drizzle 类型绑定）
4. **分页区**：`<Pagination>` 默认 pageSize=10（**Q3=A** 前端切片）

**Part 4 — 详情占位页 `apps/readest-admin/src/app/books/[id]/page.tsx`**
最小骨架：fetch GET /api/admin/books/[id]，渲染卡片白底 + 24px 内边距 + heading-2 标题 + 简单字段列表（不实现 SGTP §10.4 完整详情页）。后续 P1-x 任务接管。

### MVP 不做

- 详情页 SGTP §10.4 完整改造（本任务只做占位骨架）
- 编辑页 / 删除 API / 复制操作（独立任务）
- 上传新书 UI（依赖 Upload 组件，独立任务）
- 高级筛选（DatePicker / 多字段筛选）—— Input 之外的表单组件留给独立任务
- 跨列拖动表头宽度（SGTP 要求但 MVP 后置）
- 排序 / 表头筛选（SGTP §8.9 明确暂不定义）
- 业务术语 spec 里其他 enum（部门 / 角色 / 资料分类）—— 本次只填密级

## Acceptance Criteria

**原子组件**

- [ ] `Input` / `Table` / `Pagination` / `StatusTag` / `SecrecyBadge` / `IconButton` 全部新建，含单测覆盖各 variant / 状态色 / props 边界
- [ ] Table 是泛型 `Table<T>`，columns 类型推导能在 books 列表页拿到 `BookWithMetadata` 精确类型（TypeScript 编译期验证）
- [ ] SecrecyBadge 4 个值 (0/1/2/3) 渲染对应中文标签 + SGTP 功能色（公开绿 / 一般灰 / 重要橙 / 核心红）
- [ ] StatusTag 备好 5 个 variant 但本任务不消费（验证组件存在 + 单测，不在列表页使用）

**业务术语沉淀**

- [ ] `apps/readest-admin/src/libs/business.ts` 暴露 `SECRECY_LEVELS` + `SecrecyLevel` type，SecrecyBadge 从这里 import 不重复定义
- [ ] `.trellis/spec/readest-admin/business-glossary.md` 存在，明确密级 4 级；声明此文件是 admin 业务 enum 单一可信源
- [ ] grep `apps/readest-admin/src/` 不再出现 hardcoded 中文密级标签（'公开'/'一般'/'重要'/'核心'）—— 全部从 SECRECY_LEVELS import

**列表页**

- [ ] 浏览器访问 `localhost:3001/books`（`X-Mock-User: admin`）渲染 SGTP 标准 4 区
- [ ] 表头背景 `#F2F3F7` / 行 hover `#F9F9FB`（实测 computed style）
- [ ] 筛选框输入"abc"过滤 title 包含"abc"的书（前端模糊，case-insensitive）
- [ ] Reset 按钮清空筛选词
- [ ] 当书目 > 10 时分页器出现，pageSize=10，支持上下页 + 跳页
- [ ] 操作列：下载图标点击触发文件下载（302 redirect 到 presigned URL）；详情图标点击跳到 `/books/[id]`
- [ ] 占位 "新增/导入/导出" 按钮 disabled 不可点
- [ ] 详情占位页能渲染（即使只是字段列表）

**门禁**

- [ ] `pnpm --filter @readest/readest-admin test` 全绿（含组件单测 + 列表页集成测试）
- [ ] `pnpm --filter @readest/readest-admin lint` 全绿（tsgo + biome）
- [ ] `pnpm --filter @readest/readest-admin build` 成功
- [ ] 浏览器实测 SGTP 视觉合规（4 区结构 / 颜色 / 间距）

## Definition of Done

- 浏览器访问 `localhost:3001/books`（X-Mock-User: admin）看到 SGTP 风格表格
- `pnpm test` / `pnpm lint` 全绿
- 新原子组件有单测（Table 渲染、空数据态、Pagination 边界、StatusTag 颜色等）

## Decision (ADR-lite)

| 决策                  | 选择                                        | 理由                                                                                                 |
| --------------------- | ------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Q1 4 区做哪几个       | **B 4 区都做 + 占位筛选/操作**              | 符合 SGTP §8.1 视觉结构；占位结构留好后续 P1-x 替换 onClick 即可，不动布局                           |
| Q2 操作列做到什么程度 | **C 下载（真）+ 详情链接（占位 page）**     | 下载利用已有 acquisition endpoint 真功能；详情占位 page 启动列表/详情联动；不做 edit/copy/delete API |
| Q3 分页方式           | **A 前端分页**                              | admin 资料库初期 < 100 本，全量 fetch 零压力；性能优化属独立任务                                     |
| Q4 搜索               | **A 前端标题模糊**                          | 跟 Q3 一致的数据模型假设；最常用搜索就是标题；多字段搜索独立任务                                     |
| Q5 原子组件粒度       | **C 抽组件 + Drizzle 类型绑定**             | SGTP §2.1 组件优先；Drizzle schema → libs/books → Table column.render 类型贯通                       |
| Q6 SecrecyBadge       | **C 用 SGTP 功能色映射密级 4 级**           | StatusTag 5 种状态色语义保留给 conversion_jobs；SecrecyBadge 自己做严重度阶梯                        |
| 业务 enum 沉淀        | **business.ts + business-glossary.md 双源** | 代码层单一可信源 + spec 层人类阅读入口；后续部门/角色 enum 都进来                                    |
| 密级 4 级             | **公开 / 一般 / 重要 / 核心**               | 公司专属业务术语                                                                                     |

## Out of Scope

参见 "MVP 不做"。

## Technical Notes

- API 入口：`apps/readest-admin/src/app/api/admin/books/route.ts` GET
- 列表页位置：`apps/readest-admin/src/app/books/page.tsx`
- SGTP 表格规范：`.trellis/spec/readest-admin/frontend/tables.md`
- SGTP 页面模式：`.trellis/spec/readest-admin/frontend/page-patterns.md`
- 设计 token：`.trellis/spec/readest-admin/frontend/tokens.md` + `apps/readest-admin/tailwind.config.ts`
- 现有 Books 表字段：见 `apps/readest-admin/src/db/schema.ts`
