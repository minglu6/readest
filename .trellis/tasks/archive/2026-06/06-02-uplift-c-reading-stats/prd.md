# Epic C —— 读书计时 + 阅读时长排行榜

> 父任务：`.trellis/tasks/06-02-platform-uplift/prd.md`。决策：**全站实名，周榜 + 总榜**，每人可看自己名次。
> 现状（测绘）：用户端有完整进度框架可复用（`relocate` 事件 → `readerStore` → `useProgressAutoSave` → `useProgressSync` → `/api/sync`），但**完全没有时长/会话/统计表**。

## 切片

### C1 前端阅读计时器（本次）

- `src/store/readerStore.ts` ViewState 加 `readingSession?: {startedAt, accumulatedMs, lastActivityAt}`。
- 新 hook `src/app/reader/hooks/useReadingTimer.ts`：进书 startSession；每 ~10s tick 累加 accumulatedMs；**活跃检测**（距上次 relocate/交互 >5min 视为不活跃、暂停计时）；`relocate`(FoliateViewer:137) 更新 lastActivityAt。
- 在 FoliateViewer/ReaderContent 调用 hook；离开/卸载(beforeunload + cleanup)时结算会话。

### C2 会话上报 + 后端表（本次）

- Supabase 迁移（`apps/readest-app/supabase/migrations/`）：`reading_sessions(id, user_id, book_hash, meta_hash, duration_ms bigint, started_at, ended_at, pages_read int, created_at, deleted_at)` + 索引 (user_id, started_at)。RLS/或沿用本项目 user_id 模式（注意：本 fork 数据走 /api/\* + service-role + userNo，不是 RLS——参照 `/api/sync` 的鉴权与 ownership）。
- API `src/pages/api/reading-sessions.ts` POST：鉴权(verifySsoAccessToken，dev 下 mock 短路) → 写 reading_sessions（user_id=userNo）。会话结束/周期(≥某阈值)上报；复用 sync 客户端鉴权风格。
- 防刷：单次时长上限、活跃检测过滤。

### C3 排行榜（下一切片）

- 聚合：周榜(近7天 SUM duration) + 总榜，按 user 聚合；物化视图或聚合查询；实名需 `user_registry` 暴露昵称(user_code/display)。
- API `src/pages/api/reading-leaderboard.ts` GET：返回 周榜/总榜 + 自己名次。
- 用户端排行榜页：全站实名，周榜+总榜切换，本周时长大数字 + 环形进度 + 头像/昵称 + 名次（参照微信读书排行榜），走 Adwaita/E-ink/RTL。入口（库页/菜单）。

## 验收（须浏览器实测，主会话会话注入登录 + 开书）

- [ ] 开书阅读累加时长、活跃检测生效、会话上报到 reading_sessions（查 Supabase 行）。
- [ ] 排行榜页展示全站周榜+总榜与自己名次。
- [ ] `pnpm test` + `pnpm lint` 通过；E-ink + RTL 通过。

## 约束

- 复用现有 relocate/store/sync 框架；不破坏阅读/进度/同步。
- 鉴权与数据 ownership 跟随本 fork 既有模式（/api + userNo + service-role / dev mock 短路）。
- 多设备：按 user 聚合；单次会话上限防刷。
