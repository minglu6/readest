# 用户端书单：收藏管理员书单 + 个人书单(tags)

> 来源：竞品调研报告 #4(P1)。母报告 `.trellis/tasks/archive/2026-06/06-02-uplift-b-collections/research/competitive-reading-systems-report.md`。

## 目标

微信读书式「我的书单」：用户端可①**收藏/关注管理员书单**(同步跨端)②用 **Book.tags 建 M:N 个人书单**，从书架把书加入/移出。可见范围天然继承部门/密级(用户只看到同步给自己的书)。

## 已确认决策(用户 2026-06-04)

- 个人书单载体 = **`Book.tags[]`**(M:N，已随 transform/sync 走，UI 未用)。与现有"分组(group, 1:1 文件夹)"并存互补。
- 收藏管理员书单 = **同步跨端**(新建后端表 + API，不用本地)。
- 用户不能导入书(`isImportEnabled()=false`)；书全来自管理端同步；"加书"=组织同步来的书。

## 现状(已核查)

- 管理端书单 → 同步为 `book.collections` jsonb([{name,isFeatured}])，用户端只读、按 name 匹配。`deriveCollections`/`filterBooksByCollection`/`bookInCollection` 在 `src/app/library/utils/libraryUtils.ts`。
- 发现区 `DiscoveryHeader` 有"按书单浏览" chips(点击 onSelectCollection 过滤书架到该书单名, URL `collection` 参数)。
- `Book.tags?: string[]` 已在 `transform.ts`(toDB/fromDB: `tags`)与 sync 字段内；UI 无 tags 编辑/显示。
- 多选模式 `SelectModeActions` 有"Group"(分组)入口；GroupingModal 是 1:1 文件夹。
- 同步走 `verifySsoAccessToken` + service-role + userNo(无 RLS)，参照 `reading-sessions`/`user_registry`/`sync`。`pushLibrary` 在 import 禁用时被 gated；本地 `saveLibraryBooks`→IndexedDB 始终生效。

## 切片

### 切片 1：收藏/关注管理员书单(同步跨端)

- **后端**：迁移 `supabase/migrations/0006_user_collection_follows.sql`：表 `user_collection_follows(user_id text, collection_name text, created_at timestamptz default now(), PK(user_id, collection_name))` + 索引。SECURITY 同 fork(service-role)。
- **API** `src/pages/api/user/collection-follows.ts`：GET(列出本人关注的 collection_name[])/POST{collection_name}(关注)/DELETE{collection_name}(取关)。Bearer 鉴权、userNo 归属、dev mock 短路。
- **客户端** lib + hook：拉取/增删关注；本地乐观更新。
- **UI**：
  - "按书单浏览" chips 上加**收藏星标**切换(关注/取关)。
  - 发现区新增 **「收藏的书单」** 区(在"按书单浏览"之上或之内)：列出本人关注且当前仍存在的书单(与 deriveCollections 取交集；已不存在的关注不渲染)，点击=过滤书架到该书单(复用现有 onSelectCollection)。
- 可见性：关注的只是 collection 名；过滤仍基于本人已同步的书，天然不越权。

### 切片 2：个人书单(Book.tags, M:N)

- **数据**：用 `Book.tags[]`。加/移=改 book.tags 后 `saveLibraryBooks`(本地必生效)+ 走既有 book 同步路径(能 push 则跨端，不能则本地)。
- **UI**：
  - 多选模式新增「加入个人书单」动作(SelectModeActions)：弹层选已有个人书单(tags 汇总)或新建(输入名)→ 给选中书追加该 tag。
  - 发现区/书架新增 **「我的书单」** 区：从所有书 tags 汇总个人书单列表(带计数)，点击=按 tag 过滤书架(新增 `tag` 过滤，类似 collection)。
  - 卡片/详情可显示其所属个人书单 tag(可选)，并支持移出。
- 与"分组(folder)"并存：分组=独占文件夹，个人书单=M:N 标签。

## 验收(须浏览器实测，主会话注入登录)

- [ ] 收藏书单：chip 星标关注/取关；「收藏的书单」区出现并可点击过滤；关注同步(切设备/重登仍在 → 至少 API 持久)。
- [ ] 个人书单：多选书加入/新建个人书单；「我的书单」区按 tag 过滤；移出生效。
- [ ] 删除的管理员书单不在收藏区残留报错。
- [ ] `pnpm test` + `lint` 通过；E-ink + RTL 通过。

## 约束

- 走 fork 既有鉴权/数据模型(/api + userNo + service-role + dev mock 短路)；E-ink/RTL/逻辑属性；主色 #FF9233；TS 严格无 any。
- 不破坏现有 collections 浏览、groups、sync、progress、发现区/书架。
- 不引入新设计语言；复用 BookCover/原语/DiscoveryHeader 结构。
