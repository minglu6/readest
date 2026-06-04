# Epic B —— 书单/合集 + 检索 + 推荐 + 用户端美化

> 父任务：`.trellis/tasks/06-02-platform-uplift/prd.md`（架构/数据模型/设计约束/已确认决策）。
> 决策：书单=**多对多**合集；推荐书目=**管理员精选 + 最新上传**。

## 切片与顺序

先做**管理端地基（B1+B2）**（可在 Docker 栈+mock 鉴权验证、独立于封面线）；再做同步 B3；最后用户端 B4（需用户栈/SSO 验证）。

### B1 数据模型（管理端 Drizzle，本切片）

- 新增表（`apps/readest-admin/src/db/schema.ts`）：
  - `book_collections`：`id uuid pk`, `name text notNull`, `description text`, `isFeatured boolean default false`（精选→用户端推荐）, `coverKey text`（书单封面，可空）, `ownerUserCode text`, `position integer default 0`, `createdAt`, `updatedAt`。
  - `book_collection_items`：`collectionId uuid fk→book_collections(id) onDelete cascade`, `bookId uuid fk→books(id) onDelete cascade`, `position integer default 0`, `createdAt`；复合主键 `(collectionId, bookId)`。多对多。
- `pnpm --filter @readest/readest-admin db:generate` 生成 migration SQL（**应用 db:migrate 需 Docker Postgres**，本切片只生成+提交 SQL，应用留到栈起来）。
- 删除书单：`book_collection_items` 级联删除（书本身不删）；删除书：items 级联清理。

### B2 管理端 CRUD + UI（本切片）

- API（`src/app/api/admin/collections/`，仅 SUPER_ADMIN，复用 `resolveUserFromRequest`/responses）：
  - `POST /api/admin/collections`（name, description, isFeatured）
  - `GET /api/admin/collections`（列表 + 每个书单的书数量）
  - `PUT /api/admin/collections/:id`（改 name/description/isFeatured）
  - `DELETE /api/admin/collections/:id`（级联清 items）
  - `POST /api/admin/collections/:id/books`（批量加入：bookIds[]）
  - `DELETE /api/admin/collections/:id/books`（批量移出：bookIds[]）
  - 变更后 fire-and-forget 触发 sync（书单归属变化 = 用户端需重算）——本切片可仅预留 trigger 调用点，实际 fan-out 在 B3。
- `src/libs/collections.ts`：CRUD 原语（参照 `libs/books.ts` 风格）。
- UI：
  - 列表页 `BooksListClient.tsx`：左侧**书单导航**（全部 / 未分组 / 各书单+数量），点击过滤右侧表格；顶部「新建书单」按钮 → 弹层（name/description/精选开关）；当前书单可编辑/删除。
  - 批量归类：表格支持多选行 → 「加入书单」操作（选目标书单）。
  - `BookFormDrawer.tsx`（create 模式）：新增「所属书单」**多选**（可同时选多个，如"曹老师书单"+"推荐"），上传时一并提交（route 接 `collection_ids`）；edit 模式可改归属。
  - 详情页：显示所属书单（多个 chip）。
- 设计走 SGTP（token、按钮无阴影、新增中文标签进 `src/libs/business.ts` 如「书单」「新建书单」「精选」「未分组」）。

### B3 同步到用户端（后续切片，不在本次）

- Supabase 新增 `collections` + `book_collections`（多对多）+ books 可 join；syncWorker fan-out 书单归属 + isFeatured。

### B4 用户端重设计（后续切片，需 SSO/用户栈验证，不在本次）

- 参照微信读书布局（走 Adwaita/E-ink/RTL）：顶部大搜索 + 热搜胶囊；按书单分区浏览；首页「推荐书目」=精选书单 + 最新上传；检索增强（按书单过滤）。

## 本切片验收（B1+B2 管理端）

- [ ] schema + migration SQL 生成；`pnpm --filter @readest/readest-admin lint` + `test:run` 通过。
- [ ] collections CRUD + 加入/移出书 API 有单测。
- [ ] 管理端可建书单、按书单过滤、上传时多选书单、批量归类（**Docker 栈起来后浏览器实测**）。

## 约束

- 与现有 `category`(内容分类) / `departments`(权限) 正交，互不替代。
- 不破坏现有上传/同步/审计链路。
- Biome 无 `any`；中文业务标签集中 `business.ts`。
