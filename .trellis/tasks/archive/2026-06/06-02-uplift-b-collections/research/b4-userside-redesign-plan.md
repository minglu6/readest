# B4b 用户端库页 weread 式重设计 — 实现方案

> 目标：把"简陋"的平铺书架升级为参照微信读书首页的分区式发现界面，**走 Adwaita/E-ink/RTL 设计系统、主色 #FF9233**（借鉴布局/信息架构，不照搬配色）。封面已能渲染（B4a）、`book.collections` 已可用（jsonb [{name,isFeatured}]）。

## 现状（实测）

- 库页 `src/app/library/page.tsx` + `components/Bookshelf.tsx`（Virtuoso 虚拟网格）+ `LibraryHeader.tsx`（顶部搜索，URL `q`）+ `BookItem`/`GroupItem` + `BookCover`(已渲染真封面)。
- 已有：搜索（正则/模糊）、groupBy(none/group/series/author)、viewMode(grid/list)、排序、导入、同步状态。
- "简陋"主因：纯平铺网格、无发现/推荐分区、无书单浏览入口。

## 设计映射（weread → 本项目）

微信读书首页：顶部大搜索+热搜胶囊 → 「继续阅读」横向卡 → 「推荐/猜你喜欢」大封面卡 → 「分类/书单」宫格。映射为库页顶部新增**发现区**（在现有书架网格之上），现有网格保留为"全部书籍"。

## 切片（低风险、可增量验证）

### B4b-1 发现区组件（核心视觉改观）

新增 `src/app/library/components/DiscoveryHeader.tsx`（或 LibrarySections），在 Bookshelf 网格上方渲染，仅当未处于搜索/分组筛选态时显示：

1. **继续阅读**：`reading_status==='reading'` 或有 progress 的书，横向滚动紧凑卡（小封面+书名+进度）。空则不显示该区。
2. **推荐书目**（= 管理员精选 + 最新上传，已确认决策）：
   - 精选：`book.collections` 含 `isFeatured` 的书；按书单分组小标题。
   - 最新上传：按 `uploadedAt` 倒序取前 N。
   - 大封面卡横向滚动（复用 BookCover）。
3. **按书单浏览**：从所有书的 `book.collections[].name` 汇总出书单列表，渲染为可点击 chips/宫格；点击 → 过滤书架到该书单（复用现有过滤机制，新增按 collection 过滤）。

- 设计：surface 分级（Window bg-base-200 / Card bg-base-100）、`eink-bordered`、逻辑属性、板块标题 `text-lg font-semibold tracking-tight` + 描述。横向滚动在 E-ink 下退化为可换行/分页。

### B4b-2 检索增强

- `libraryUtils.createBookFilter` 增加按 `collections[].name` 匹配；LibraryHeader 搜索框可保留，增加"热搜/最近"留后续。
- 顶部搜索视觉对齐 weread（更突出的圆角大搜索框，走 daisyUI input + eink-bordered）。

### B4b-3 书架卡片打磨

- 网格卡间距/圆角/阴影按 Adwaita 收敛；封面立体感（已有 book-spine）适度。E-ink 必检。

## 验收（须浏览器实测，主会话用会话注入登录验证）

- [ ] 库页顶部出现「继续阅读 / 推荐书目（精选+最新）/ 书单」分区，封面真图渲染。
- [ ] 点书单 chip 过滤书架；搜索可命中书单名。
- [ ] 搜索/分组态下发现区让位（不喧宾夺主）。
- [ ] `pnpm test` + `pnpm lint` 通过；E-ink（Settings→Misc）+ RTL（逻辑属性 grep=0）通过。

## 约束

- 不破坏现有 Virtuoso 虚拟化、导入、同步、groupBy/viewMode、阅读入口。
- 发现区数据来自已加载的 `libraryBooks`（含 coverImageUrl/coverUrl/collections/uploadedAt/reading_status/progress），不额外请求。
- 复用现有原语（BookCover、primitives、settings primitives），不另起视觉语言。
