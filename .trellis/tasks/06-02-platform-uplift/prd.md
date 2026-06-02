# Readest 阅读平台体验升级

> 父任务（伞形）。参照微信读书重设计管理端 + 用户端，分三个 Epic 子任务推进。
> 子任务：`06-02-uplift-a-cover-watermark` / `06-02-uplift-b-collections` / `06-02-uplift-c-reading-stats`

## 1. 目标

把现状「功能可用但简陋」的管理端 + 用户端，升级为参照微信读书信息架构的阅读平台：

1. 管理端按**书单/合集**组织书库，支持「按书单上传」「新建书单（如曹老师书单）」。
2. 用户端可**检索**、按书单浏览、首页有**推荐书目**。
3. 修复**用户端封面不显示** bug 与**水印显示**问题。
4. 新增**读书计时** + **阅读时长排行榜**。
5. 整体 **UI 美化**（融入各 Epic，不单列）。

## 2. 已确认的产品决策（2026-06-02 与用户确认）

| 决策点   | 结论                                                                                |
| -------- | ----------------------------------------------------------------------------------- |
| 推进顺序 | 按推荐顺序全做：A 封面+水印 → B 书单+检索+推荐(+用户端美化) → C 计时+排行榜         |
| 书单模型 | **多对多**：一本书可属多个书单（"书单/合集" 统一概念，"曹老师书单" 即一个合集）     |
| 排行榜   | **全站实名**，**周榜 + 总榜**，每人可看自己名次                                     |
| 推荐书目 | **管理员精选 + 最新上传**（不依赖阅读数据，可先上线；热门部分等 Epic C 数据后可补） |

## 3. 设计参照（微信读书 → 落到本项目设计系统）

**借鉴**：浅灰底 + 顶部大搜索框（带热搜胶囊）+ 封面网格 + 板块化推荐（"继续阅读 / 推荐 / 书单 / 分类"）+ 两种书卡（紧凑横向卡 / 大封面卡）+ 阅读时长大数字 + 环形进度 + 周榜实名排名。

**约束（不可照搬）**：

- **用户端** = Adwaita + E-ink + RTL 设计系统，主色 `#FF9233`（橙，非微信绿）。所有新表面加 `eink-bordered`，主操作 `btn-primary`，间距/层级用 `bg-base-100/200/300`，方向用逻辑属性（`ps-/pe-/ms-/me-/start-/end-`）。借鉴**布局与信息架构**，**配色与组件走自身设计系统**。参考 `apps/readest-app/DESIGN.md`、`.trellis/spec/readest-app/frontend/*`。
- **管理端** = SGTP v3.3 企业规范，token 来自 `.trellis/spec/readest-admin/frontend/tokens.md`，中文标签集中在 `src/libs/business.ts`，按钮无阴影。参考 `.trellis/spec/readest-admin/frontend/*`。

## 4. 现状与根因（来自代码库测绘 2026-06-02）

### 架构

- **管理端** `apps/readest-admin`（Next.js 16，:3001）：上传 → MinIO `books/raw/{hash}.{ext}` + 管理端 Postgres（`books`/`book_metadata`）。同步 worker（`syncWorker.ts`）按部门 fan-out 到 Supabase `books`。设计 SGTP。
- **用户端** `apps/readest-app`（Next.js 16 + Tauri，:8081 需 `PORT=8081`）：库页 `src/app/library`（Bookshelf + Virtuoso 网格），阅读器 `src/app/reader`（FoliateViewer + foliate-js）。Supabase（`books`/`book_configs`/`book_notes`/`files`/`user_registry`/`book_shares`）。
- **DB 分离**：管理端私有 Postgres vs 用户端 Supabase，单向 fan-out（按 `departments` 交集 + 密级）。

### 封面 bug 根因（两层）

- 浅层：`apps/readest-app/src/components/BookCover.tsx:74,95` `src={book.metadata?.coverImageUrl || book.coverImageUrl!}`，两 URL 皆空时把 `undefined` 传给 Next `<Image>` → 报错 → 走 fallback。`!` 仅骗过 TS。
- 深层：**管理端上传只存原始文件、从不抽取封面**，`books.coverKey` 字段闲置；`transformAdminBookForSupabase`（`syncWorker.ts`）不带封面 URL。管理员推下来的书在用户端**天生无封面源**。
- 彻底修复 = 前端兜底渲染 + 管理端抽封面写 `coverKey` + 同步封面 URL 到 Supabase + 用户端优先用远端封面。

### 水印问题（待复现确认）

- `apps/readest-app/src/app/reader/components/WatermarkOverlay.tsx`。候选根因：① 鉴权竞态（`:182` user 未加载完即 `return null`，最可能）② SVG `patternTransform=rotate(-30)` 浏览器兼容 ③ 定位上下文（`inset:0` 需 positioned 祖先）。**实现前需先在浏览器复现确认**具体表现。

### 书单/合集

- 管理端仅 `category`(刊物/读物/报告/其他) + `departments`(权限)，**无任何文件夹/书单表**。用户端 `books` 仅有无约束文本 `group_id/group_name`。
- 用户端**检索已存在**：`LibraryHeader.tsx` 搜索框 + `libraryUtils.ts:createBookFilter`（正则/模糊匹配 title/author/format/group/description）。可复用增强。

### 计时/排行榜

- **完全没有**时长/会话/统计表。但进度框架完整可复用：`relocate` 事件（`FoliateViewer.tsx:137`）→ `readerStore.setProgress` → `useProgressAutoSave`(debounce 1s) → `useProgressSync` → `/api/sync`。

## 5. 数据模型（目标）

### 用户端 Supabase（新增 migrations，沿用 RLS `auth.uid()=user_id` 模式）

```sql
-- 书单/合集（多对多）
collections(id uuid pk, owner text, name text, description text,
            is_featured bool default false,  -- 管理员精选 → 首页推荐
            cover_url text, position int, created_at, updated_at, deleted_at)
book_collections(collection_id uuid, book_hash text, user_id uuid, position int, created_at)
  -- 一本书可属多个书单

-- 阅读会话与统计
reading_sessions(id uuid pk, user_id uuid, book_hash text, meta_hash text,
                 started_at timestamptz, ended_at timestamptz,
                 duration_ms bigint, pages_read int, last_location text,
                 created_at, deleted_at)
-- 排行榜：周榜用物化视图或 reading_stats 日聚合表
reading_stats(user_id, stat_date, total_duration_ms, total_pages, books_count, ...)

-- books 增字段
books.cover_url text         -- 远端封面（管理端同步 / 本地导入回填）
books.total_read_seconds bigint default 0
books.last_read_at timestamptz
```

- 排行榜需在 `user_registry` 暴露昵称（`user_code`/display name）供实名展示。

### 管理端 Postgres（Drizzle）

```ts
book_collections(id, name, description, isFeatured, ownerUserCode, coverKey, createdAt, updatedAt)
book_collection_items(collectionId, bookId)   -- 多对多
// books.coverKey 启用：上传时抽封面存 MinIO books/cover/{hash}.{ext}
```

- 同步：`syncWorker` 扩展，把书单归属（denormalized collection 名称/ids）+ 封面 URL fan-out 到 Supabase。

## 6. Epic 拆解

### Epic A —— 封面 + 水印修复（子任务 a）

- A1 前端封面兜底：`BookCover.tsx` 无 URL 时直接渲染 fallback，杜绝 `undefined` src。先写失败测试（test-first）。
- A2 管理端封面管线：上传抽取封面（EPUB/PDF 首页/内嵌）→ 存 MinIO `books/cover/{hash}` → 写 `books.coverKey`；提供已存量书的回填脚本/接口。
- A3 同步封面：`syncWorker` 增加 `cover_url` 映射；Supabase `books` 加 `cover_url`；用户端 `BookCover`/`bookService` 优先远端封面。
- A4 水印：浏览器复现 → 定位 → 修（最可能加 `isIdentityLoading` 等待 + 兜底）→ 回归测试。
- **验收**：用户端库页书封面正常显示（管理员推送的书也有封面）；阅读器水印稳定显示，刷新/翻页/换书不丢。**须浏览器实测**。

### Epic B —— 书单/合集 + 检索 + 推荐 + 用户端美化（子任务 b）

- B1 数据模型：管理端 + Supabase 书单表（多对多）+ migrations。
- B2 管理端：新建/编辑/删除书单；上传表单选目标书单（可多选）；列表页左侧书单导航 + 批量加入书单；书单可标"精选"。
- B3 同步：书单归属 + is_featured fan-out 到用户端。
- B4 用户端：库页重设计（参照微信读书布局，走 Adwaita）—— 顶部大搜索 + 按书单分区浏览 + 首页"推荐书目"（精选书单 + 最新上传）。检索增强（按书单过滤）。
- **验收**：管理员建"曹老师书单"并按书单上传/归类；用户端能检索、按书单浏览、首页见推荐。**须浏览器实测**。

### Epic C —— 读书计时 + 时长排行榜（子任务 c）

- C1 前端计时器：`readerStore` 加 `readingSession`；`useReadingTimer` hook（活跃检测，5min 无翻页暂停计时）；`relocate` 更新活跃时间。
- C2 上报：会话结束/周期上报 → `/api/reading-sessions`；复用 sync 框架。
- C3 排行榜：`reading_sessions` + 周/总聚合；`/api/reading-leaderboard`；用户端排行榜页（全站实名，周榜+总榜，含本周时长大数字 + 环形进度 + 自己名次）。
- **验收**：阅读累计时长被记录；排行榜展示全站周榜+总榜与自己名次。**须浏览器实测**。

## 7. Out of Scope（本次）

- 不接入真实微信读书数据/账号；不做社交关注/书友圈；不做付费会员。
- 不改 koplugin / foliate-js 子模块核心（除非封面/计时必须）。
- 徽章/成就系统、月榜（排行榜先做周榜+总榜）列为后续可选。

## 8. 工程约束

- 用户端改动：跑 `pnpm test` / `pnpm lint`(biome+tsgo) / `pnpm fmt:check`；E-ink（Settings→Misc 切换）+ RTL（逻辑属性 grep=0）必检。
- 管理端改动：token 来自 SGTP spec；中文标签进 `business.ts`；`pnpm db:generate`+`db:migrate`。
- 主色 `#FF9233` 三处同步（tokens.md / admin tailwind / app themes.ts）若变更。
- UI 完成判定：**必须浏览器实测后才算完成**（不靠 lint/test 即宣称完成）。
