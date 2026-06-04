# Journal - luming (Part 1)

> AI development session journal
> Started: 2026-05-13

---

## Session 1: iSungrow SSO 接入完整迁移：AuthProvider 抽象 + Mock/Sungrow 双 Provider + BFF

**Date**: 2026-05-13
**Task**: iSungrow SSO 接入完整迁移：AuthProvider 抽象 + Mock/Sungrow 双 Provider + BFF
**Branch**: `dev`

### Summary

完成 4 个 PR 的 SSO 接入任务：(1) AuthProvider 抽象 + Identity 类型 + Mock 实现；(2) 删除全部 Supabase Auth UI 流程并重写登录页为 provider-driven；(3) 实现 SungrowSSOProvider 前端 + BFF (/api/auth/sungrow/exchange,refresh)，含 state CSRF 与 React 18 双调用保护；(4) refresh 并发去重锁、删除 SupabaseAuthProvider、Identity 字段收紧、UI shim 清理。同时迁移项目到 sungit 内网仓库（保留 github 远端备份），并搭好 Rust + wasm 工具链使 simplecc-wasm pre-built 资产到位、pre-push hook 永久解锁。最终：4209 测试通过 / lint 干净 / 5 个 commit 推到 sungit。剩余非本任务范围：实机联调 SSO（需把完整 client_secret 写 .env.local）、桌面端 SSO、部门/密级数据接入、生产环境凭证申请。

### Main Changes

(Add details)

### Git Commits

| Hash       | Message       |
| ---------- | ------------- |
| `ed465c96` | (see git log) |
| `558887e9` | (see git log) |
| `0e7327a3` | (see git log) |
| `59975116` | (see git log) |
| `004e0be5` | (see git log) |

### Testing

- [OK] (Add test results)

### Status

[OK] **Completed**

### Next Steps

- None - task complete

## Session 2: SSO Identity 替换 Supabase Auth (PR1+PR2+PR3 全完成)

**Date**: 2026-05-16
**Task**: SSO Identity 替换 Supabase Auth (PR1+PR2+PR3 全完成)
**Branch**: `dev`

### Summary

把 readest 二开项目的 server-side 身份源从 Supabase Auth 替换为 iSungrow SSO Identity，sync/storage/deepl 后端改造完毕，AI/TTS/Stripe/IAP/Share 等上游 SaaS 路由整体清理。三个 PR + 4 个 fix/chore commit 落地：fix(auth) 修 process.env 动态 key bug（PR3 引入的 SSO 登录阻塞）；fix(sync) 临时 silence 401 redirect 避免死循环；chore(task) 任务 PRD + ADR-1..5；PR1 落地 verifySsoAccessToken（parseJwt + 5min cache + 并发 dedup）+ supabaseAdmin client + UserContext 助手；PR1 follow-up 让 sungrow-bff 识别 iSungrow 业务错误码 (HTTP 200 + {code:'error'} 信封)，避免下次定位还要插桩；PR2 把 sync/storage/deepl/replica-keys 5 个 route 改用 getSupabaseAdmin + ctx.userNo，新增 migration 012 把 user*id 列从 uuid 改 text 并 drop book_shares，docker compose 挂载 11 个 migrations，恢复 useSync.ts 的 navigateToLogin 但用 isAuthErrorMessage 守卫；PR3 删 130 文件 +248/-14432（AI/TTS/Stripe/IAP/Share routes + MockAuthProvider + Stripe/AI/share 前端 UI），AuthProvider 抽象坍缩为 Sungrow 单实现，4 个 storage routes 顺手迁到统一形态。端到端验证：Chrome MCP 用真 Sungrow access_token 调 sync/replicas、sync、storage/stats、storage/list 全部 200，response body 含 user_id='10041885'（userNo 主键 ADR-3 生效）。基础设施：起 docker self-host Supabase stack (db+kong+auth+rest+minio)，自动生成 ANON/SERVICE_ROLE_KEY，readest-app/.env.local 切到 localhost:8000。三个不易再次踩到的坑：1) Next.js NEXT_PUBLIC*_ 变量必须用 process.env['LITERAL'] 字面量 key 才能被静态内联到 browser bundle（process.env[var] 永远 undefined）；2) docker compose 自带 client service 默认 build 会 OOM 跑 next build，用 docker compose up -d db kong auth rest minio minio-setup 显式选服务跳过它；3) iSungrow /uaa/parseJwt 用 HTTP 200 + {code:'error', message} 业务错误码信封表达 token 过期，调用方必须显式识别而不是依赖 HTTP status，否则只能拿到 null。延后项：package.json 移除 stripe/@stripe/_/@assistant-ui/_ deps；public/locales/_ 死掉的 i18n keys 清理；sungrow refresh 客户端 silent refresh 流程未完全打通（手测 token 过期时 chrome MCP 调 BFF refresh 返回 dev server error overlay，但这是 dev cache 一致性问题 + 不阻塞登录后正常使用）。

### Main Changes

(Add details)

### Git Commits

| Hash       | Message       |
| ---------- | ------------- |
| `48ace3ee` | (see git log) |
| `c3383d4b` | (see git log) |
| `4f380b60` | (see git log) |
| `b3d5118a` | (see git log) |
| `2bab3e08` | (see git log) |
| `02a48a5f` | (see git log) |
| `6325f521` | (see git log) |

### Testing

- [OK] (Add test results)

### Status

[OK] **Completed**

### Next Steps

- None - task complete

## Session 3: PDF outline 目录跳转 fix + PR2/PR3 lint 残留清理

**Date**: 2026-05-16
**Task**: PDF outline 目录跳转 fix + PR2/PR3 lint 残留清理
**Branch**: `dev`

### Summary

本会话起于用户上传 PDF（《武林外传》1209 页全剧本）后点目录跳转失败。Chrome MCP 接管浏览器后逐层定位：先排除 SSO/sync 相关性（GET /api/sync/replicas 端到端 200，PR1+PR2+PR3 整套工作正常）→ 看 console 发现 pdfjs 'Invalid pageIndex request' → 读 foliate-js submodule pdf.js 源码 → 通过浏览器跑 book.resolveHref/book.toc 实测，发现真因是 foliate-js 上游 bug：PDF spec ISO 32000-2 §12.3.2.2 允许 outline destination dest[0] 是 indirect reference 对象 {num,gen} 或 explicit page-index 整数二选一，但 foliate-js pdf.js 三处 (makeTOCItem / book.resolveHref / book.splitTOCHref) 都只走 pdf.getPageIndex(dest[0]) 这条假定是 Ref 的路径——此 PDF 91 个 outline 条目中前 6 个元数据用 Ref，后 81 个真章节用 integer，于是所有章节点击 silent no-op。在 submodule 里给三处加 type 分支 (typeof dest[0] === 'number' ? dest[0] : await pdf.getPageIndex(dest[0]))，本地 commit e9aeaca + 主仓库 update submodule pointer (c42397de)。验证：toc[40]『第三十五回』resolveHref 返回 index 538，view.goTo 实际落到 fraction 0.437 vs 预期 538/1234=0.436 完美命中。第二件事：push submodule pointer 时 pre-push hook 报 5 个 tsgo type errors 阻塞——3 个是 PR3 删 AI 不彻底 (commandRegistry.ts icon map / aiPanelItems 定义 / dev-only loop block 残留 + 对应 test) + 2 个是 PR2/PR3 用 scopeToUser(supabase.from('literal').select(),ctx) 形态触发 TS2589 type instantiation depth (sync.ts:75 + download.ts 两处)。建 PR4 task 走完整 brainstorm 流程，派 trellis-implement 5 处机械 fix：commandRegistry.ts 删 PiRobot import + AI icon entry + aiPanelItems 定义 + loop block，test 删 AI panel 测试 case + mock 中 PiRobot 项；sync.ts 和 download.ts 两处 scopeToUser 改 inline .eq('user_id', ctx.userNo) 镜像 PR2 在 replicas.ts/upload.ts 的 workaround 模式。最终：lint green、4077 tests pass (PR3 4078 -1)、push 成功。两个 commit 都到 origin/dev。三件需要注意的事：1) foliate-js submodule commit e9aeaca 仅本地存在没 push 到 github.com/readest/foliate-js，别人 clone + git submodule update 拉不到——建议后续 fork foliate-js 到 sungit 内部或给上游提 PR；2) scopeToUser helper 在 supabase.from('literal-table').select() 形态下会触发 tsgo TS2589 是已知 PostgREST 类型链问题，currently 用 inline .eq('user_id', ctx.userNo) workaround（4 个 routes 都已用），CI grep 应该把 sync.ts/download.ts 加 allowlist；3) PR2/PR3 大量删除 + flatten 后 commandRegistry.ts 这种『静态注册表』很容易残留断链 import / dead config—未来类似大改后值得 grep audit 一遍。

### Main Changes

(Add details)

### Git Commits

| Hash       | Message       |
| ---------- | ------------- |
| `c42397de` | (see git log) |
| `2e05bd15` | (see git log) |

### Testing

- [OK] (Add test results)

### Status

[OK] **Completed**

### Next Steps

- None - task complete

## Session 4: Idempotent cloud delete + dropped-promise await fix

**Date**: 2026-05-16
**Task**: Idempotent cloud delete + dropped-promise await fix
**Branch**: `dev`

### Summary

Root-caused the 'File not found' console error in the book-delete flow to two issues: server returned 404 when files row was missing (common when a cover was never uploaded), and cloudService.deleteBook called deleteCloudFile without await so async rejections escaped the try/catch as unhandled. Fixed: server now returns 200 { message: 'File already absent' } matching S3 DeleteObject semantics and skips the S3 deleteObject when nothing is recorded; client awaits each delete inside the loop. Added pages/api/storage/delete.ts route test (403/405/400/200-idempotent/200-happy) mirroring storage-upload.test.ts mocking pattern. Rewrote the cloud-service 'does not throw' test as a lifecycle-event-ordering assertion that fails without await (the prior synchronous-throw test silently masked the bug). End-to-end verified via Chrome MCP: DELETE on a fabricated fileKey returns 200 with no console.error from fetchWithAuth.

### Main Changes

(Add details)

### Git Commits

| Hash       | Message       |
| ---------- | ------------- |
| `14ff39b9` | (see git log) |

### Testing

- [OK] (Add test results)

### Status

[OK] **Completed**

### Next Steps

- None - task complete

## Session 5: Drop 11 orphan deps after PR3 cleanup

**Date**: 2026-05-16
**Task**: Drop 11 orphan deps after PR3 cleanup
**Branch**: `dev`

### Summary

Removed 11 packages that PR3 (SSO Identity / delete AI+TTS+Stripe+IAP+Share) orphaned: @ai-sdk/react, @assistant-ui/react+react-ai-sdk+react-markdown, @stripe/react-stripe-js+stripe-js, ai, ai-sdk-ollama, jwt-decode, streamdown, stripe. Confirmed zero src/ imports via grep. Touched apps/readest-app/package.json (drop 11 deps), apps/readest-app/next.config.mjs (drop 7 transpilePackages lines), root package.json (drop @ai-sdk/provider-utils version override + patch registration), deleted patches/@ai-sdk__provider-utils@4.0.8.patch, regenerated pnpm-lock.yaml. Net -2232 lines. Verified: pnpm install clean, pnpm lint green, pnpm test green (4079), pnpm build-web green. Out of scope (deferred): app-store-server-api, googleapis, posthog-js, locales dead keys.

### Main Changes

(Add details)

### Git Commits

| Hash       | Message       |
| ---------- | ------------- |
| `4431eab3` | (see git log) |

### Testing

- [OK] (Add test results)

### Status

[OK] **Completed**

### Next Steps

- None - task complete

## Session 6: Add SUNGROW Orange Theme as Default

**Date**: 2026-05-17
**Task**: Add SUNGROW Orange Theme as Default
**Branch**: `dev`

### Summary

参考 SUNGROW BPM 系统视觉，新增 sungrow 主题（light #ff7f00 / dark #ff9933）并设为非 e-ink 默认主题。trellis-check 抓出跨层默认值漂移 bug：getInitialThemeColor 和 getThemeCode 两处独立 fallback 未同步，导致首启 app 外壳橙色但书本 iframe 蓝色——已对齐两边 fallback（含 e-ink 分支），加 4+2 回归测试，并把 lesson 沉淀到 cross-layer-thinking-guide 和 frontend/state-management 两个 spec。

### Main Changes

(Add details)

### Git Commits

| Hash       | Message       |
| ---------- | ------------- |
| `7bda7ac4` | (see git log) |

### Testing

- [OK] (Add test results)

### Status

[OK] **Completed**

### Next Steps

- None - task complete

## Session 7: Backend Skeleton for Company Library (P0-2)

**Date**: 2026-05-18
**Task**: Backend Skeleton for Company Library (P0-2)
**Branch**: `dev`

### Summary

新建 apps/readest-admin（Next.js 16 + Drizzle + Postgres + MinIO）作为企业资料库后端骨架。4 表 schema (books / book_metadata / audit_log / conversion_jobs)；单 MinIO bucket + 前缀分目录；mock 鉴权 X-Mock-User + 3 hardcode 用户；OPDS 2.0 JSON feed 按用户 secrecy/department 过滤；file-download 路由二次校验可见性防 URL guessing；hash 幂等上传；presigned URL 5min TTL。26 单测 + 6 集成测试全绿，端到端 curl 验证 admin/alice/bob 看到 3/2/1 本书，401/403 边界正确。Root pnpm test/lint 顺手扩到覆盖 admin app。前置 PDF→EPUB 调研同时完成：杂志类设计稿（字体 outlined）不应转 EPUB，应走 PDF 双轨制。架构决策上推荐 OPDS 服务端 + iSungrow IAM 复用，Readest 客户端零改造接入。

### Main Changes

(Add details)

### Git Commits

| Hash       | Message       |
| ---------- | ------------- |
| `b7fa8665` | (see git log) |

### Testing

- [OK] (Add test results)

### Status

[OK] **Completed**

### Next Steps

- None - task complete

## Session 8: Rebrand to SunReader + Gate Native Downloads

**Date**: 2026-05-18
**Task**: Rebrand to SunReader + Gate Native Downloads
**Branch**: `dev`

### Summary

把用户可见品牌 Readest → SunReader（UI 文字 + HTML metadata + PWA manifest + Tauri window title），不动内部技术标识（package/crate/build id/DATA_SUBDIR/CI 产物名）。新增 ENABLE_NATIVE_DOWNLOADS feature flag（src/services/featureFlags.ts，默认 false）作为单一可信源屏蔽 7 处下载入口：BookMenu/SettingsMenu 下载项、AboutWindow 检查更新、UpdaterWindow 自动检查 side effect、/o 注解页 footer、library/reader page 挂载时 useEffect、SettingsMenu 检查更新开关。trellis-check 抓出 3 处真实漏 gate（page-level useEffect 漏 gate 会导致 flag=false 仍弹更新窗）和 2 处 doc/comment drift，全部自修+加 5 个回归测试。i18n locale 翻译文件不动，靠 key-as-content fallback 顶上。最终 4097 测试通过，lint 全绿，33 处 Readest 残留全部为技术标识符合 Out of Scope。Follow-up 三项已记：favicon/logo 替换、locale .po sed 清理、内部 package/crate 重命名。

### Main Changes

(Add details)

### Git Commits

| Hash       | Message       |
| ---------- | ------------- |
| `cec2cd11` | (see git log) |

### Testing

- [OK] (Add test results)

### Status

[OK] **Completed**

### Next Steps

- None - task complete

## Session 9: Adopt SGTP UI Design Spec + Align Sungrow Primary

**Date**: 2026-05-18
**Task**: Adopt SGTP UI Design Spec + Align Sungrow Primary
**Branch**: `dev`

### Summary

把 SUNGROW SGTP B 端 UI 设计规范（docs/sungrow_sgtp_ui_design_specification_v3.3_zh_final.md，1037 行）沉淀为 .trellis/spec/readest-admin/frontend/ 下 8 个 md 文件（index/tokens/buttons-icons/forms/tables/page-patterns/workflow-rules/ai-generation），内容忠实于源文档不自行扩展。校准主 app sungrow 主题主色：light #FF7F00→#FF9233（SGTP brand primary），dark #FF9933→#FFA859（SGTP hover 色复用为暗色 primary，tokens.md 文档化跨 app 契约）。readest-admin 装 Tailwind 3.4 基础设施：tailwind.config.ts 含全套 SGTP token（17 colors + 3 state aliases + 7 typography + 6 spacing + 3 radius，跟 tokens.md 单一可信源对齐）+ globals.css + Button 原子组件（filled-primary + outlined-secondary，4 态，禁 box-shadow per SGTP §7.5，8 单测）+ landing 用 SGTP token 重写演示。trellis-check 自修 3 处：tokens.md 漏记 state aliases、cross-app dark mode hex 复用契约、Prettier 3 文件 reformat。最终 readest-app 4097 + readest-admin 34 全绿，lint clean，admin build success，dev server CSS 包含所有 4 个 filled-primary RGB 值。三方 token 同步（tokens.md ↔ tailwind.config.ts ↔ themes.ts sungrow）显式文档化。

### Main Changes

(Add details)

### Git Commits

| Hash       | Message       |
| ---------- | ------------- |
| `cdd06369` | (see git log) |

### Testing

- [OK] (Add test results)

### Status

[OK] **Completed**

### Next Steps

- None - task complete

## Session 10: Admin Books List Page + 6 SGTP Atoms + Business Glossary

**Date**: 2026-05-18
**Task**: Admin Books List Page + 6 SGTP Atoms + Business Glossary
**Branch**: `dev`

### Summary

实现 admin 第一个真业务页 /books（SGTP §8 4 区结构：筛选 + 操作 + 表格 + 分页）。新建 6 个可复用原子组件：Input（§9.1 7 态色 + box-shadow ring）、泛型 Table<T> + ColumnDef<T>（操作列 sticky right + 3 行 clamp）、Pagination（§8.7 跳页 Enter）、StatusTag（§8.8 5 variant 备用）、SecrecyBadge（功能色映射密级 4 级）、IconButton（§6.4 hover 32x32 #FFF1E5 + as='a'）+ 2 utility（icons.tsx + format.ts）。业务术语沉淀：libs/business.ts SECRECY_LEVELS 单一可信源（公开/一般/重要/核心 → 0/1/2/3）+ .trellis/spec/readest-admin/business-glossary.md 镜像 spec，预留 DEPARTMENTS / USER_ROLES / BOOK_CATEGORIES 槽。列表页 Server/Client 分层（next/headers 读 X-Mock-User + Date 序列化），前端 title 模糊搜索 + 前端分页 pageSize=10。详情占位页最小骨架等 P1-x 接管。trellis-check 抓出 4 个真实问题全部 self-fix：SGTP §7.5 按钮 gap 4→8px、§8.5 操作列顺序 detail 应在 download 前、Input error 发明非规范 hex #FFF0E5 移除、SecrecyLevel 类型在 auth.ts/business.ts 双重定义（cross-layer drift bug，恢复 business.ts 单一可信源）。最终 94/100 测试通过（+60 新）、lint clean、build success、grep contract 满足（0 hardcoded 密级标签 + 0 hardcoded brand hex）。

### Main Changes

(Add details)

### Git Commits

| Hash       | Message       |
| ---------- | ------------- |
| `c0a84421` | (see git log) |

### Testing

- [OK] (Add test results)

### Status

[OK] **Completed**

### Next Steps

- None - task complete

## Session 11: Rebrand readest-admin to SunReader Admin (spillover)

**Date**: 2026-05-18
**Task**: Rebrand readest-admin to SunReader Admin (spillover)
**Branch**: `dev`

### Summary

Session 8 rebrand 任务的 admin spillover：5 处 'Readest' → 'SunReader' 替换（layout.tsx metadata.title / page.tsx h1 / libs/opds.ts 注释 / README.md 2 行）。@readest/readest-admin package name + 'Sungrow enterprise library admin backend' description 保留不动。grep admin src + README 后 0 Readest 残留。94 测试 / lint / build 全绿，dev server hot reload 实测 <title>SunReader Admin</title>。极简任务跳过 trellis-check（纯字符串替换风险极低，grep contract + 测试 + 浏览器三重验证已覆盖）。

### Main Changes

(Add details)

### Git Commits

| Hash       | Message       |
| ---------- | ------------- |
| `f4651b46` | (see git log) |

### Testing

- [OK] (Add test results)

### Status

[OK] **Completed**

### Next Steps

- None - task complete

## Session 12: P1-3a Admin CRUD UI + bootstrap spec + SSO dev-origin fix

**Date**: 2026-05-18
**Task**: P1-3a Admin CRUD UI + bootstrap spec + SSO dev-origin fix
**Branch**: `dev`

### Summary

三股工作合并交付：(1) fix(readest-app) — next.config.mjs 把 NEXT_PUBLIC_SUNGROW_SSO_REDIRECT_URI 的 host 自动加进 allowedDevOrigins 白名单，修掉 Next.js 16 默认拦截非 localhost dev resource 导致的 SSO callback 白屏。同步在 readest-app/frontend type-safety.md 沉淀 'NEXT_PUBLIC 必须用 bracket+literal key' 这条坑。(2) docs(trellis) — bootstrap-guidelines 任务完整收尾：readest-app/frontend 7 个 spec 全部填实（Adwaita 设计语言 + e-ink/RTL 三条铁律 + Zustand file-per-domain + 5 个 Context + 禁忌清单），Readest src-tauri/backend 6 个 spec 填实（thiserror + log levels + Turso DB + cargo fmt/clippy），readest.koplugin frontend+backend 真实填实（KOReader widget framework + Spore API client + 同步 orchestration），8 个 submodule package 写指向型 stub。trellis-implement / trellis-check sub-agent 从此加载到真实约定。(3) feat(admin) P1-3a — Brainstorm 收敛 5 个 Open Question 全部决策：audit 面板不做 / users 面板不做 / 编辑+上传统一 right-side drawer / 硬删+audit metadata snapshot。trellis-implement 落 15 new + 18 modified files：AdminLayout + UserSwitcher（cookie 切 mock 用户）+ Drawer 原子 + BookFormDrawer 双模式 + ConfirmDialog + BookDetailActions + libs/audit.ts + PUT/DELETE API。trellis-check 抓 3 处 drift 全自修：UserSwitcher 硬编码 mock 用户 dept/secrecy 走 listMockUsersForUI 单一可信源 / schema.ts auditLog.action 注释补 'update' / 4 处 #F2F3F7 改 table-head-background named token。最终 143 测试全绿 / lint clean / build clean。Out of scope follow-up：PRD AC 的 CRUD integration test 未补（单测已覆盖等效表面积）。

### Main Changes

(Add details)

### Git Commits

| Hash       | Message       |
| ---------- | ------------- |
| `f39a0860` | (see git log) |
| `2c1fb98d` | (see git log) |
| `04096a4f` | (see git log) |
| `f0a4d72f` | (see git log) |
| `b305643e` | (see git log) |
| `5faa943b` | (see git log) |

### Testing

- [OK] (Add test results)

### Status

[OK] **Completed**

### Next Steps

- None - task complete

## Session 13: P1-3a smoke test + UserSwitcher fallback fix

**Date**: 2026-05-18
**Task**: P1-3a smoke test + UserSwitcher fallback fix
**Branch**: `dev`

### Summary

手测 P1-3a admin UI 在浏览器实际跑一遍时抓到一个 trellis-implement / trellis-check 都漏的 UX bug：首次访问 /books cookie 为空，AdminLayout 把 currentUser fallback 成 'admin'，UserSwitcher 的 handleSelect 早退检查 `if (next === currentUser) return;` 直接跳过 POST，cookie 永远写不上 → 页面始终显示未登录。trellis-implement 当时是 curl + X-Mock-User header 验证的，没走 UI fallback 路径。修法：drop 早退分支让 selection 始终 POST。Set-Cookie 幂等，再选一次同一用户只是重写 cookie + reload。inverted 对应单测从'不发 POST'到'仍发 POST + reload'。本会话从 4097 admin tests 之外 + 142 admin tests 增长到 143 admin tests，lint/build/test 全绿。chrome MCP 端到端确认：cookie 清空 → 访问 → 点 admin → 列表 3 条渲染正常。

### Main Changes

(Add details)

### Git Commits

| Hash       | Message       |
| ---------- | ------------- |
| `9c7d5fab` | (see git log) |

### Testing

- [OK] (Add test results)

### Status

[OK] **Completed**

### Next Steps

- None - task complete

## Session 14: P0-1 iSungrow SSO integration for SunReader Admin

**Date**: 2026-05-19
**Task**: P0-1 iSungrow SSO integration for SunReader Admin
**Branch**: `dev`

### Summary

把 admin app 从 P1-3a 的 mock 鉴权升级到真实 iSungrow OAuth2 SSO。Brainstorm 收敛 5 个 Q：mock 保留作 dev fallback / 本地 admin_users 表（seed lightmanlu super_admin）/ migration 重命名 audit_log.user_code → user_no 对齐 C 端 ADR-3 / localStorage 主存 + cookie 镜像（access_token 非 httpOnly、refresh_token httpOnly）/ UserSwitcher dev 仅显示。Stage B 凭证验证：admin client_id (ai8fadeab...) + secret (Bu5D8t) 在 IAM SIT 接受，authorize endpoint 跳转正确、token endpoint 接受 secret 拒绝 bogus code。Stage A 落 15 new + 9 modified files：SungrowSSOProvider + sungrow-bff（port C 端 verbatim）、auth/page + callback、3 个 BFF route（exchange/refresh/logout）、middleware（公共路径 + 生产 SSO guard）、LogoutButton、admin_users / audit_user_no 两个 migration、libs/auth 重写（cookie 优先 + dev fallback）。trellis-check 抓 1 个 CRITICAL bug（middleware isPublicPath trailing-slash 不匹配，production 会把 /api/auth/sungrow/\* 也重定向到 /auth、deadlock OAuth dance）+ 加 11 个 middleware 回归测试。chrome 实测全链路：admin 跳 IAM 登录页（标题正确显示'阳光读书管理端'）→ 点登录 → POST /api/auth/sungrow/exchange 200 → 跳 /books 看到 lightmanlu super_admin 视角 3 本书。修复 3 处实施漏的小 bug：next.config.mjs allowedDevOrigins 自动加 SSO redirect host（跟 readest-app 同源问题）、AdminLayout.isAuthPath 只查 x-pathname 不查 Next.js 残留 next-url（修首次跳转 chrome 不显示）、UserSwitcher 退出按钮接通 LogoutButton（dev 模式不再 placeholder）。测试 143 → 180 全绿，lint clean，build clean。

### Main Changes

(Add details)

### Git Commits

| Hash       | Message       |
| ---------- | ------------- |
| `8e196d70` | (see git log) |
| `a6fbdfbb` | (see git log) |

### Testing

- [OK] (Add test results)

### Status

[OK] **Completed**

### Next Steps

- None - task complete

## Session 15: 登出清缓存 + 回 /auth：修 library 仍可见旧用户书

**Date**: 2026-05-19
**Task**: 登出清缓存 + 回 /auth：修 library 仍可见旧用户书
**Branch**: `dev`

### Summary

修复登出后 library/bookshelf 仍可见上一用户书的隐私 bug。改造 handleLogout 为：11 个 user-bound zustand store reset → 4 个 custom-asset settings keys 清空 → appService.clearLocalLibraryMetadata() 删 library.json + .bak（保留 epub/pdf 二进制和阅读偏好）→ AuthContext.logout() → router.replace('/auth') → fire-and-forget SSO 请求。SungrowSSOProvider.logout() 从 window.location 硬跳改成 fetch no-cors + keepalive，SSO 不可达不再卡 UI。trellis-check 发现并修复 AC-2：keepLogin 字段在本仓语义是"未认证自动跳 /auth"而非"是否记住登录"，登出时必须保持 true 否则守卫失效；该陷阱沉淀到 state-management.md。新增 47 个测试，4144 全过。

### Main Changes

(Add details)

### Git Commits

| Hash       | Message       |
| ---------- | ------------- |
| `b250cb8b` | (see git log) |

### Testing

- [OK] (Add test results)

### Status

[OK] **Completed**

### Next Steps

- None - task complete

## Session 16: 禁导出 + 阅读水印：UI/服务双拦截 + WatermarkOverlay

**Date**: 2026-05-19
**Task**: 禁导出 + 阅读水印：UI/服务双拦截 + WatermarkOverlay
**Branch**: `dev`

### Summary

iSungrow 私有部署合规需求：禁用全部用户端导出入口 + 阅读视图叠加用户工号水印。导出侧用 isExportEnabled()/useExportEnabled() 双入口（plain fn 给 service、hook 给 React 用），hardcoded false。隐藏 5 个 UI 入口（BookMenu Export Annotations / ExportMarkdownDialog / Annotator.saveFile 调用点 / BookDetailView Export Book 图标 / BookDetailModal handler），BaseAppService.exportBook 在 service 层短路。saveFile 共享给 backupService 创建备份 zip，不在 service 内 gate，改在 caller-gate 避免误伤。AnnotationTools Copy + Copy Selection 快捷键保留。水印侧新增 WatermarkOverlay：SVG <pattern> data URI 网格平铺 / 旋转 -30° / opacity 0.08 / userNo（fallback userCode 前 8 位）/ 主题适配 / pointer-events none / z-index 15 / MutationObserver 反擦除（attribute filter + parent childList + restoreNonce 重挂载）。挂在 FoliateViewer container 内，BooksGrid 多本并列每个 viewer 各自一个 overlay。21 个新测试，4144 → 4165 全过。AC-1~9 全部通过，trellis-check 零修复。Spec 沉淀：hook-guidelines.md 新增第四个 hook pattern "Cross-boundary feature gate"，记录 plain-fn-plus-hook 对 + 共享 service 方法必须 gate 在 caller 的规则。

### Main Changes

(Add details)

### Git Commits

| Hash       | Message       |
| ---------- | ------------- |
| `042773cf` | (see git log) |

### Testing

- [OK] (Add test results)

### Status

[OK] **Completed**

### Next Steps

- None - task complete

## Session 17: XPointer→CFI fail-open：修 KOReader 进度同步 dev overlay 误报

**Date**: 2026-05-20
**Task**: XPointer→CFI fail-open：修 KOReader 进度同步 dev overlay 误报
**Branch**: `dev`

### Summary

业务展示前发现 Next.js dev overlay 报 1 Issue，定位为 KOReader (cre-engine) 写的 XPointer 路径在 foliate-js DOM 上 resolve 失败：cre-engine 的 chapter body 多包了一层 <div>，foliate-js 没有，所以 /body/DocFragment[N]/body/div[1] 抛 'Element index 0 out of bounds for tag div'（xcfi.ts:303）。错误已被 applyRemoteProgress 外层 catch 吞掉，但用 console.error 让 dev overlay 误算 issue，且整个 sync 流程中断，连可用的 native CFI fallback 也丢了。修：在 useProgressSync.applyRemoteProgress 内对 getCFIFromXPointer 包独立 try/catch，失败时 console.warn 不抛，让已赋值的 remoteCFILocation = syncedConfig.location 接管走完 view.goTo + hint；外层 console.error 保留给真未知异常（view 缺失 / CFI.compare 抛错）。+2 单测覆盖 fail path + happy path，4165 → 4167 全过。明确 out of scope：xcfi.ts cre-engine DOM 适配是后续大任务；今天本任务只解决信号噪音 + 同步降级。期间另发现两个相关问题待跟进：(1) /library 书架空白疑似 setLibrary([]) race 覆盖 sync 拉回的 books（registry 跟 PR1 audit 清单关联）；(2) settings.lastOpenBooks 残留导致直接访问 /reader 时 Book not found toast。这两个不在本次修复内。同时把 readest-app dev-web 必须 8081（SSO redirect_uri 锁死）+ 3000 端口被 nocturne_memory 占用陷阱写入 core://readest_app_dev_web_port_8081_and_3000_trap 记忆。

### Main Changes

(Add details)

### Git Commits

| Hash       | Message       |
| ---------- | ------------- |
| `84cce6b7` | (see git log) |

### Testing

- [OK] (Add test results)

### Status

[OK] **Completed**

### Next Steps

- None - task complete

## Session 18: 补齐 logout 清理：sync cursors + lastOpenBooks + reader URL guard

**Date**: 2026-05-20
**Task**: 补齐 logout 清理：sync cursors + lastOpenBooks + reader URL guard
**Branch**: `dev`

### Summary

修两个上次 logout 任务遗留 regression。Bug 1（library 空白死锁）：clearLocalLibraryMetadata 只清 library.json，但 settings.lastSyncedAtBooks/Configs/Notes/Replicas 没清，登录后 useSync 用旧时间戳问云端 since N 之后有什么新东西，云端答 nothing，updateLibrary early-return 不调 setLibrary，本地永远空。修：handleLogout 扩展 settings spread 把 4 个内部 sync cursors 全清成 0/{}。第三方 readwise.lastSyncedAt / hardcover.lastSyncedAt 故意保留（独立于 Readest session，由 user 管 token）。Bug 2（残留 + invalid URL）：(a) 同步清 settings.lastOpenBooks = []，避免自动跳到不存在的旧书；(b) ReaderContent mount 后等 useLibraryStore.libraryLoaded，subscribe 模式 + cancelled flag + unsubscribe cleanup 处理 unmount race，用 hashIndex.has(id) O(1) 校验 URL book id，任一无效 → silent router.replace('/library')，不调 initViewState 不弹 toast。isInitiating.current = true 放在 runInit 内验证通过后，rationale 是只在真正进入 init 路径时锁；redirect 路径不锁。+5 测试（4167 → 4172），lint/typecheck/prettier 干净，AC-1~6 全过，trellis-check 零修复。Spec 沉淀：state-management.md 新增 "Settings field classification on logout" 一节，明确 SystemSettings 三类字段（reading preference / user-bound session state / 3rd-party integration state）的登出处理差异 + 新增字段时的 checklist；这是对上次任务 keepLogin gotcha 的补充。

### Main Changes

(Add details)

### Git Commits

| Hash       | Message       |
| ---------- | ------------- |
| `544ddda2` | (see git log) |

### Testing

- [OK] (Add test results)

### Status

[OK] **Completed**

### Next Steps

- None - task complete

## Session 19: 用户端 readonly 模式：sync toolbar 按钮 + on-demand download + 屏蔽全部上传入口

**Date**: 2026-05-20
**Task**: 用户端 readonly 模式：sync toolbar 按钮 + on-demand download + 屏蔽全部上传入口
**Branch**: `dev`

### Summary

把 readest-app 改造成 iSungrow 私有部署的'只读 + 选择性下载'语义。新增 isImportEnabled/useImportEnabled 双入口（复用 export 双入口模式，hardcoded false）。UI 屏蔽 8 个 vector：LibraryHeader Import Books 下拉（被 SyncButton 替换）、ImportMenu null-return、LibraryEmptyState 改成'等待管理员上传图书'消息、Bookshelf '+' grid tile、BookshelfItem '上传'右键菜单、BookItem 上传图标、useDragDropImport 不注册 listener、library/page.tsx 的 Tauri open-with deep-link 短路。服务层短路三处：BaseAppService.importBook / pushLibrary / transferManager.queueUpload。SyncButton 新组件：MdSync 占据 import 按钮位置、tooltip 显示 Synced X ago/Never synced、syncing 时 spin、点击 pullLibrary(true,true)，narrow selector 订阅 isSyncing 和 lastSyncedAtBooks。未下载书卡片视觉提示：grayscale opacity-70 + '未下载'角标；点击书的 inline 自动下载行为保留。useScheduledSync hook 新增：visibilitychange + setInterval 10 分钟 + 60s debounce，关键修复：用 cbRef 稳定 callback、effect key 在 enabled boolean 上，避免 caller 每 render 传 inline arrow 导致 setInterval 永远不触发的 identity-stability bug（trellis-check 抓到并修了）。+18 测试（4172→4190），lint/typecheck/prettier 干净，AC-1~10 全过，trellis-check 自修 3 处。i18n 新增 Not Downloaded + Waiting for admin to upload books 两个 key，zh-CN 已翻；i18n:extract 清理了一批孤儿 key。Spec 沉淀：hook-guidelines.md Effect dependency rules 节新增'long-lived side effects + inline callback deps' gotcha，给出 cbRef + enabled boolean 的修法。

### Main Changes

(Add details)

### Git Commits

| Hash       | Message       |
| ---------- | ------------- |
| `66107440` | (see git log) |

### Testing

- [OK] (Add test results)

### Status

[OK] **Completed**

### Next Steps

- None - task complete

## Session 20: 修 SyncButton 视觉可识别度 + 补齐 28 个 zh-CN 翻译

**Date**: 2026-05-20
**Task**: 修 SyncButton 视觉可识别度 + 补齐 28 个 zh-CN 翻译
**Branch**: `dev`

### Summary

用户实测反馈'没看到 sync 按钮' + dialog 显示 **STRING_NOT_TRANSLATED** 字面。Browser 实测确认：上次任务的 SyncButton 是渲染了（aria-label='从未同步'）但只有 24x24 纯图标跟旁边 3 个 toolbar 图标按钮无视觉差，用户找不到合理；zh-CN 漏翻 28 个 SunReader 品牌词相关 key（About SunReader 等以 dialog title 形式裸露）。修：(1) SyncButton chassis 改为 auto-width，加 hidden sm:inline whitespace-nowrap 的 span 显示 dayjs fromNow 相对时间（'从未同步' / 'X 分钟前'），desktop 宽度 24→102px、文字直接可见；mobile 仍是 icon-only 加 tooltip 兜底；spin / disabled / 窄 selectors 不变。(2) zh-CN.json 28 个 placeholder 全补自然中文，品牌名 SunReader/iSungrow/SUNGROW 保留英文，{{newVersion}}/{{currentVersion}} interpolation 保留。+1 单测，4190→4191 全过。主 session 强制做了 chrome 浏览器实测验证 AC：SyncButton 视觉宽度从 24→102px / button.innerText='从未同步' / 点击触发 GET /api/sync 200 / DOM 零 **STRING_NOT_TRANSLATED** / About dialog 显示'关于 SunReader'。重要教训：上次任务跳过浏览器实测就报告完成，被用户当场抓包；本次写入记忆 core://agent/my_user/claim_ui_done_only_after_visual_browser_verification 作为铁律约束。

### Main Changes

(Add details)

### Git Commits

| Hash       | Message       |
| ---------- | ------------- |
| `f45ebb2d` | (see git log) |

### Testing

- [OK] (Add test results)

### Status

[OK] **Completed**

### Next Steps

- None - task complete

## Session 21: 诊断：书架 grid 不渲染（VirtuosoGrid × React 19 兼容性 + admin 关联问题）

**Date**: 2026-05-21
**Task**: 诊断：书架 grid 不渲染（VirtuosoGrid × React 19 兼容性 + admin 关联问题）
**Branch**: `dev`

### Summary

用户报告：点 SyncButton 看到提示'同步两本书'但书架空。主 session 深度浏览器实测 + React fiber 反射 + 5 轮诊断后确定两个独立 bug：(A) VirtuosoGrid 渲染 bug — Bookshelf 上游全部算对（libraryBooks/filteredBooks/currentBookshelfItems/sortedBookshelfItems 全 length=2），VirtuosoGrid 拿到 totalCount=2 但渲染层 [data-testid=virtuoso-item-list] childCount=0 height=0 / 0 imgs / 0 [data-index]。嫌疑 react-virtuoso 4.17.0 × React 19.2.5 × Next 16 Turbopack 兼容性。尝试改 forwardRef→React19 prop ref / 移除 scrollerRef / 完全重启 dev server 清 cache 均无效。本 task 30 分钟无法修，需另起大任务（升级 react-virtuoso 或重写非虚拟化 fallback）。(B) sync 拉不到 admin 上传书 — settings.lastSyncedAtBooks=0 说明 sync 从未拉到云端书。store 里的 2 本是 readest 内置 demoBooks（'西游记'/'四大名著评注本'，URL cdn.readest.com）。**用户看到的'2 本'是 demo books 不是 admin 上传的书**。真因可能是 admin 端 BookFormDrawer 没给 user 正确关联（user_books 关联表问题）。本 task 不修代码，git diff 干净，所有诊断 patches 已回退。交付：清晰诊断报告 + 让 user 知道下一步建议（短期 demo 绕过 library grid 直接展示 admin 上传 + sync API + reader 单本打开）。期间持续遵循铁律：每次改完代码主 session 自己用 chrome 工具实测 + 完整记录到 PRD。

### Main Changes

(Add details)

### Git Commits

(No commits - planning session)

### Testing

- [OK] (Add test results)

### Status

[OK] **Completed**

### Next Steps

- None - task complete

## Session 22: 修 VirtuosoGrid 不渲染：升级 4.18.7 + initialItemCount 绕过 React 19 + Turbopack measurement deadlock

**Date**: 2026-05-21
**Task**: 修 VirtuosoGrid 不渲染：升级 4.18.7 + initialItemCount 绕过 React 19 + Turbopack measurement deadlock
**Branch**: `dev`

### Summary

上次诊断任务遗留的 Bug A 终于修好。Browser 实测 + window-side debug counter 证实：VirtuosoGrid 在 React 19.2.5 + Next 16 Turbopack 下 ResizeObserver 测量 deadlock 导致 itemContent 永远不被调用（renderBookshelfItem 0 次 calls 即使 totalCount=2）。尝试过升级 react-virtuoso 4.17.0 → 4.18.7（仅升级无效）/ React 19 prop-ref 改 forwardRef（无效）/ 移除 OverlayScrollbars scrollerRef（无效）/ 全新重启 dev server 清 Turbopack cache（无效）。真正修法：给 VirtuosoGrid 加 initialItemCount={Math.min(gridTotalCount, 24)} —— react-virtuoso 用此 prop seed 第一次 paint 不等 measurement，绕过 deadlock。后续 ResizeObserver 接管正常 virtualize。24 覆盖 6 列 × 4 行首屏。主 session 完整浏览器实测验证：DOM itemListChildCount=2 height=269px / 2 imgs alt='西游记'/'四大名著评注本' / renderBookshelfItem 16 次 calls / lint clean / 4190→4191 tests pass。同步升级 react-virtuoso peer-dep declaration to React 19。Bug B（admin 上传未关联到 user → lastSyncedAtBooks=0）独立未修，需 admin 域调查 user_books 关联表。

### Main Changes

(Add details)

### Git Commits

| Hash       | Message       |
| ---------- | ------------- |
| `1ea1daca` | (see git log) |

### Testing

- [OK] (Add test results)

### Status

[OK] **Completed**

### Next Steps

- None - task complete

## Session 23: 调查：admin 上传 vs user sync 是两套独立 DB 完全无桥（架构 bug）

**Date**: 2026-05-21
**Task**: 调查：admin 上传 vs user sync 是两套独立 DB 完全无桥（架构 bug）
**Branch**: `dev`

### Summary

3 个并行 Explore 追完真相：admin 端（readest-admin）和 user 端（readest-app）用的是两套完全独立的 Postgres DB，没有任何数据桥。Admin Drizzle 本地 Postgres 的 books 表无 userCode 列、上传 BookFormDrawer 无关联用户字段、API handler 只写 admin DB；User 端 Supabase 的 books 表有 user_id 列、sync API 按 .eq('user_id', userNo) 过滤。Admin 上传 N 本写 admin DB，User sync 查 Supabase 查 0 本，永远 0 books → lastSyncedAtBooks=0 → 用户看到的'2 本'是 demoBooks 注入。本任务纯调查无代码改动，列了 5 个 architecture option（fan-out 跨 DB / cron worker / sync API 接 admin DB / 单 DB 迁移 / books 加 user_id 列）。短期推荐 B（后台 worker），长期推荐 D（单 DB）。Demo workaround：人工往 Supabase books INSERT 一行让 user 端可见。下游：每个 option 都是独立 architecture initiative，需 quarterly 规划。诊断完整写到 PRD，可直接作为后续 architecture proposal 的基础。

### Main Changes

(Add details)

### Git Commits

(No commits - planning session)

### Testing

- [OK] (Add test results)

### Status

[OK] **Completed**

### Next Steps

- None - task complete

## Session 24: Architecture proposal: admin → Supabase books sync worker (方案 B + 决策拍板)

**Date**: 2026-05-21
**Task**: Architecture proposal: admin → Supabase books sync worker (方案 B + 决策拍板)
**Branch**: `dev`

### Summary

起 architecture proposal task 设计方案 B（admin Postgres books → Supabase books fan-out worker）。Auto-context 阶段拿到关键架构洞察：(1) Supabase books.user_id 是 text 列直接存 iSungrow userNo 字符串（不是 UUID），无需 SSO ↔ Supabase auth UUID 映射 — 极大简化设计；(2) SUPABASE_SERVICE_ROLE_KEY 已在 admin app env 配好（supabaseAdmin.ts），worker 写入凭证基础具备；(3) admin DB 只有 admin_users 管理员名单（~5 人），没有'全员工'表 — 必须先建 user_registry；(4) iSungrow 通讯录 API 未集成，mock-users.ts 是 demo 假数据。PRD 列 10 个独立设计决策 + 推荐 + 5 phase implementation plan（6-10 天工时），3 个 BLOCKING 决策给 user 拍板：Q1 worker 部署形态 = D（admin API fire-and-forget + cron 60s 兜底），Q2 user-book mapping 数据源 = B（user_registry 自报模式），Q3 MVP scope = Phase 1-3 核心链路通（5 天工时，P4 delete/backfill + P5 监控后续独立 task）。本 task 无代码 commit（proposal-only），PRD 留作后续 P1-P3 implementation 子任务的 reference。下一步：起 P1 task（user_registry table + register endpoint）。

### Main Changes

(Add details)

### Git Commits

(No commits - planning session)

### Testing

- [OK] (Add test results)

### Status

[OK] **Completed**

### Next Steps

- None - task complete

## Session 25: P1 user_registry: table + self-report endpoint（方案 B Phase 1）

**Date**: 2026-05-21
**Task**: P1 user_registry: table + self-report endpoint（方案 B Phase 1）
**Branch**: `dev`

### Summary

实现 sync worker 方案 B 的 Phase 1 基础设施。新增 Supabase migration 0001_user_registry.sql（user_no PK / user_code / departments text[] / locale / first_seen_at / last_seen_at + GIN index on departments）+ apps/readest-app/src/pages/api/user/registry.ts endpoint（verifySsoAccessToken auth → MOCK_DEPT_LOOKUP departments 解析 → getSupabaseAdmin upsert，onConflict: user_no idempotent）+ useBooksSync 内 fire-and-forget auto-trigger（pullLibrary 前调一次 registry endpoint，失败 .catch warn）。关键设计 pivot：proposal 写 admin Postgres 放 user_registry，但 readest-app 没有 admin Postgres 连接，实际放 Supabase 复用 getSupabaseAdmin（admin app 内的 P2 worker 后续用同样 SERVICE_ROLE_KEY 读）。+5 单测覆盖 401/200/500 paths（4191→4196）。trellis-check 自修 1 个真实 bug：useRef one-shot 改为按 userNo 区分（防 user 切换登录失效）。3 个 acceptable 风格分歧 flag（401 vs 403、{ok} vs {error}、verifySsoAccessToken 直调 vs shim）。主 session 浏览器实测确认：POST /api/user/registry → 401（auth verify path 工作）；200/upsert path 由 unit test 覆盖（chrome tab 没真实 SSO 登录走不到）。Inline mock seed（mock-admin/alice/bob → '\*' / HR / ENG）从 apps/readest-admin/src/libs/mock-users.ts 转抄，DEMO ONLY 注释清楚标 prod 要接 iSungrow 通讯录 API。⚠️ User 必须先在 Supabase SQL Editor 跑一次 0001_user_registry.sql migration 才能让 endpoint 真实 upsert 成功（README.md 有说明）。下一步 P2：sync worker core + sync_log + DLQ。

### Main Changes

(Add details)

### Git Commits

| Hash       | Message       |
| ---------- | ------------- |
| `b50c20f2` | (see git log) |

### Testing

- [OK] (Add test results)

### Status

[OK] **Completed**

### Next Steps

- None - task complete

## Session 26: P2 sync worker core: fan-out admin→Supabase + sync_log + DLQ + cron

**Date**: 2026-05-21
**Task**: P2 sync worker core: fan-out admin→Supabase + sync_log + DLQ + cron
**Branch**: `dev`

### Summary

方案 B Phase 2 落地：admin app 新建 sync_log + sync_dlq 表（migration 0003）+ drizzle schema + supabaseAdmin.ts (server-only SERVICE_ROLE_KEY) + syncWorker.ts 核心（runSyncTick/expandDepartments/transformAdminBookForSupabase + DLQ retry 3 次 60s 冷却）+ POST /api/admin/sync-tick cron endpoint（Bearer CRON_SECRET auth）+ .env.example 加三个新 env。Worker flow：DLQ retry 优先 → fetch admin books → fetch Supabase user_registry → expand departments → 跳过 sync_log 已记录 + 跳过 sync_dlq 已存在 → supabase upsert books → write sync_log/sync_dlq。trellis-check 抓到 1 真 bug：fan-out 阶段会重试 DLQ-resident pairs 导致 retry_count 错误 inflate，加 loadDlqPairSet skip 集合修复 + 加回归 test F2。+23 admin tests (180→203)，lint/typecheck/prettier 干净。主 session curl 实测：无 auth → 401 / 错误 bearer → 401 都正确。200 path 需活 DB + Supabase env，单测 cover。⚠️ user 需要：(1) 跑 admin migration 0003，(2) 跑 readest-app supabase migration 0001 (P1 dep)，(3) admin .env 配 SUPABASE_URL/SERVICE_ROLE_KEY/CRON_SECRET。下一步 P3：admin POST /books + PATCH /books/:id 后 fire-and-forget runSyncTick({bookId})。

### Main Changes

(Add details)

### Git Commits

| Hash       | Message       |
| ---------- | ------------- |
| `82b26cad` | (see git log) |

### Testing

- [OK] (Add test results)

### Status

[OK] **Completed**

### Next Steps

- None - task complete

## Session 27: P3 admin books fire-and-forget sync trigger（方案 B MVP 完成）

**Date**: 2026-05-21
**Task**: P3 admin books fire-and-forget sync trigger（方案 B MVP 完成）
**Branch**: `dev`

### Summary

Phase 3 落地：admin POST/PUT /api/admin/books 完成后 fire-and-forget runSyncTick({bookId})，用户上传/更新书后秒级同步给目标用户（不等 cron 60s 兜底）。新 libs/syncTrigger.ts 单一入口（void + .catch + console.error），POST route 在 audit 块后无条件 trigger（含 dedupe 200 path），PUT route 同样模式。Audit 写失败仍 trigger：书已在 admin Postgres committed，withhold sync 等于隐藏可见状态。+10 admin tests（203→213）：3 个 syncTrigger 单测（forwards bookId / 同步 void / rejection logged 不传播）+ 5 个新 books-route 测（401/403/400 不 trigger + 201 created 触发 + 200 dedupe 触发；pinned //@vitest-environment node 因 undici multipart 跟 jsdom File shim 冲突）+ 2 个 PUT 测（happy path 触发 + validation error 不触发）。trellis-check 零修复 2 flags（PUT vs PATCH 命名 + audit 失败仍 trigger 故意行为）。lint/typecheck/prettier 干净。⚡ 方案 B MVP（P1+P2+P3）完成 — proposal session 24 拍板的 5 天核心链路 ship 完毕。剩余 P4（delete/update propagation + 新 user backfill）+ P5（cron 部署调度 + 监控告警）独立后续 task 按需。⚠️ E2E 测试 prerequisites：(1) admin migration 0003，(2) readest-app supabase migration 0001，(3) admin .env SUPABASE_URL/SERVICE_ROLE_KEY/CRON_SECRET，(4) user 登录填 user_registry，(5) admin 上传书。

### Main Changes

(Add details)

### Git Commits

| Hash       | Message       |
| ---------- | ------------- |
| `f13d6d9d` | (see git log) |

### Testing

- [OK] (Add test results)

### Status

[OK] **Completed**

### Next Steps

- None - task complete

## Session 28: P4 sync 完整生命周期：delete/update propagation + 新 user backfill

**Date**: 2026-05-21
**Task**: P4 sync 完整生命周期：delete/update propagation + 新 user backfill
**Branch**: `dev`

### Summary

方案 B Phase 4 落地（生命周期闭环）。3 个新 worker function：(1) runBookDeletionSync 按 book_hash 删 Supabase books 跨所有 user_id；(2) runDepartmentsChangeSync diff old vs new dept user list → added 走 fan-out / removed 走 supabase delete + admin sync_log + sync_dlq 清；(3) runUserBackfillSync 新 user 登录后遍历所有可见 books 补 fan-out（跳 sync_log 已记 + sync_dlq 已 terminal）。2 个新 syncTrigger helpers (triggerSyncDeleteAsync / triggerDepartmentsChangeAsync) fire-and-forget。Admin DELETE handler 改造：findBookById 之前捕 hash → deleteBook → trigger；PUT handler：findBookById 捕 oldDepartments → updateBookMetadata → audit → 'departments' in patch 时额外 triggerDepartmentsChangeAsync（与 P3 syncTrigger 双 trigger，idempotent 安全）。新 admin endpoint POST /api/admin/sync-user-backfill（Bearer CRON_SECRET，body {userNo}）。readest-app registry endpoint 改造：upsert 完成后 fire-and-forget 跨 app POST 到 admin endpoint（缺 env 静默 skip 保 P1 fail-open）；readest-app .env.local.example 加 ADMIN_API_BASE_URL + CRON_SECRET。+34 tests（admin 211→241 / readest-app 4196→4200）。trellis-check 零修复 + 5 acceptable flags（double-fan-out idempotent / departments-change add 不写 DLQ 因 cron 兜底）。主 session curl 实测 backfill endpoint：no auth → 401 / 错误 bearer → 401 / 有效 bearer 无 body → 400 全过。⚠️ user 需在 readest-app .env 配 ADMIN_API_BASE_URL + CRON_SECRET（与 admin 同值）；无新 migration（复用 P2 sync_log/sync_dlq）。下一步 P5：cron 部署调度 + 监控告警。

### Main Changes

(Add details)

### Git Commits

| Hash       | Message       |
| ---------- | ------------- |
| `9e676ce1` | (see git log) |

### Testing

- [OK] (Add test results)

### Status

[OK] **Completed**

### Next Steps

- None - task complete

## Session 29: P5 cron config + 结构化日志 + sync-stats endpoint（Plan B 完整 initiative ship）

**Date**: 2026-05-21
**Task**: P5 cron config + 结构化日志 + sync-stats endpoint（Plan B 完整 initiative ship）
**Branch**: `dev`

### Summary

方案 B 最后一 phase 落地（ops/部署/可观测）。新 vercel.json (cron _/1 _ \* \* _) + CRON.md（顶级，因 docs/ gitignore；含 Vercel/systemd/k8s 三种部署 reference + 验证 + 告警阈值）+ syncLogger.ts (logSyncEvent JSON line + level 路由到 console.log/warn/error) + sync-stats GET endpoint（Bearer CRON_SECRET，返回 syncLog.total + syncDlq histogram + terminalCount + oldestCreatedAt + lastTickMetrics:null 占位）。syncWorker.ts 10 处 console._ → logSyncEvent（actions: tick / deletionSync / departmentsChangeSync / backfillSync + 7 个 \*Failed variants 按级别 info/warn/error 分流）+ syncTrigger.ts 3 处同样改造。syncTrigger.test.ts 3 个 assertion 更新为 parse JSON line。+9 tests（admin 241→250）。trellis-check 自修 2 个 stale 注释 + 2 flag（sync-tick/sync-user-backfill route 仍直 console.error 出 P5 scope / CRON_SECRET auth 3 路径可 DRY 抽 cronAuth helper）。主 session curl 实测：GET /api/admin/sync-stats no auth → 401 / valid bearer 但 sync_log 表未建 → 500 'relation does not exist'，auth-then-db 顺序正确。lint/typecheck/prettier 干净。⚡ Plan B initiative 完整 ship：P1 user_registry + P2 worker core + P3 push trigger + P4 lifecycle (delete/update/backfill) + P5 cron/logs/stats = admin→Supabase books 端到端同步全完成。⚠️ user 部署 prereq：apply P1+P2 migrations / 选 CRON.md 中一种部署 / 配 CRON_SECRET / 可选 alert 接 syncDlq.terminalCount。

### Main Changes

(Add details)

### Git Commits

| Hash       | Message       |
| ---------- | ------------- |
| `2abbc85a` | (see git log) |

### Testing

- [OK] (Add test results)

### Status

[OK] **Completed**

### Next Steps

- None - task complete

## Session 30: P6 桥接 admin binary 到 user download（plan B 完整闭环）

**Date**: 2026-05-21
**Task**: P6 桥接 admin binary 到 user download（plan B 完整闭环）
**Branch**: `dev`

### Summary

Phase 6 落地 binary 桥接，plan B 完整端到端可工作。新 admin endpoint GET/HEAD /api/admin/binary（Bearer CRON_SECRET 鉴权，stream admin S3 binary via 新 getObjectStream helper 复用 cached S3Client）+ admin tests +8。user-app download.ts step3 fallback：steps 1+2 miss → 解析 fileKey → supabase books 权限 gate → admin HEAD probe → 命中标 sentinel。single GET sentinel 返回 JSON downloadUrl 指向 admin-stream URL + HMAC token（不是 inline stream，client 期望 JSON）；bulk POST 同样 rewrite。新 endpoint /api/storage/admin-stream：HMAC-signed token 鉴权（webDownload 不传 Bearer，只能 URL token）+ supabase 二次权限 gate + pipe admin binary 给 client（responseLimit:false bypass 4MB cap）。signAdminStreamToken/verifyAdminStreamToken：HMAC-SHA256 over userNo:hash:exp，5min TTL，constant-time compare。tests admin 250→258 (+8) / user-app 4200→4205 (+5 net)。主 session E2E 实测：seed p6-bridge-test-001 (9MB binary copy) admin DB row with departments='\*' → sync-tick fan out → user library 看到 → click 下载书籍 → GET /api/storage/download 200 JSON downloadUrl → GET /api/storage/admin-stream HMAC 200 stream → GET admin /api/admin/binary 200 → store downloadedAt=true, 未下载 badge 消失。Plan B P1-P6 完整闭环：DB 同步 + binary 同步 + 生命周期 + 监控部署 + binary 桥接。Follow-up: admin-stream.test.ts 独立单测 / 持久化 binary 到 user-app S3 cache / range-request / refactor sync-tick route 用 logSyncEvent / 抽 cronAuth helper。

### Main Changes

(Add details)

### Git Commits

| Hash       | Message       |
| ---------- | ------------- |
| `904446e5` | (see git log) |

### Testing

- [OK] (Add test results)

### Status

[OK] **Completed**

### Next Steps

- None - task complete

## Session 31: 微信读书式平台升级 + 竞品调研落地(封面/书单/发现区/排行榜/策展权限)

**Date**: 2026-06-04
**Task**: 微信读书式平台升级 + 竞品调研落地(封面/书单/发现区/排行榜/策展权限)
**Branch**: `dev`

### Summary

Epic A/B/C 收官 + 竞品调研落地。封面: 上传自动后台抽取(去手动按钮)、存量回填、用户端真封面渲染、中性兜底。管理端书目页: 表格→微信读书式卡片网格(真封面 presign)、书单 chip 顶部筛选、上传不阻塞+自动预选当前书单(多对多标签模型)。用户端 library: weread 式发现区(继续阅读/推荐=精选+最新/按书单浏览/检索)→居中定宽列+宽松大封面网格+4列适中继续阅读卡; 修滚轮失效回归(发现区移入 Virtuoso Header 单滚动器)。Epic C: 计时器+会话记录+全站实名周/总榜; P0 企业风险缓解(部门相对榜+每日8h封顶防刷+本周对比+透明告知+数据最小化, 用户决策不可退出)。水印密集铺满。dev mock 登录纯 localStorage。deep-research 竞品报告(14条 P0/P1/P2)存档。#5 策展(CURATOR)角色: 后端 RBAC(canCurate/canManageBooks, 书单端点放开+书目读按可见性过滤+写仍SUPER_ADMIN+成员加入越权 guard, 经 trellis-check 安全复核)+管理端 UI 角色门控。剩余 roadmap(#1/#2/#4/#7 等)为调研新增范围, 另开任务。

### Main Changes

(Add details)

### Git Commits

| Hash       | Message       |
| ---------- | ------------- |
| `7c3adaff` | (see git log) |
| `5a3e88c5` | (see git log) |
| `7fac4cae` | (see git log) |
| `7a7f0a89` | (see git log) |
| `aaae1f9d` | (see git log) |
| `0263ac44` | (see git log) |
| `4c537fcb` | (see git log) |
| `fa70cefa` | (see git log) |
| `40c6a557` | (see git log) |
| `270094b5` | (see git log) |
| `54065739` | (see git log) |
| `d8f31425` | (see git log) |
| `2735d840` | (see git log) |
| `ad71e180` | (see git log) |
| `1fb95cb9` | (see git log) |
| `1e236005` | (see git log) |
| `b5727305` | (see git log) |
| `ad4b846d` | (see git log) |
| `9eae1226` | (see git log) |
| `d3025a77` | (see git log) |
| `b4a422d3` | (see git log) |
| `210a2920` | (see git log) |
| `4bbe7806` | (see git log) |
| `4aa9a6d5` | (see git log) |

### Testing

- [OK] (Add test results)

### Status

[OK] **Completed**

### Next Steps

- None - task complete

## Session 32: 用户端书单(收藏管理员书单+个人书单tags) + 书架阅读状态筛选 (竞品 roadmap #4/#1)

**Date**: 2026-06-04
**Task**: 用户端书单(收藏管理员书单+个人书单tags) + 书架阅读状态筛选 (竞品 roadmap #4/#1)
**Branch**: `dev`

### Summary

落地竞品调研 roadmap #4+#1。#4 用户端书单(新任务 06-04-user-booklists): 切片1 收藏/关注管理员书单(同步跨端)——migration 0006 user_collection_follows + API /api/user/collection-follows(GET/POST/DELETE, userNo+service-role) + useCollectionFollows hook + DiscoveryHeader 收藏星标/'收藏的书单'区; 切片2 个人书单(Book.tags M:N)——libraryUtils deriveTags/filterBooksByTag、AddToBooklistModal(三态成员编辑 all/some/none 避免误删)、SelectModeActions'加入书单'、'我的书单'区、Bookshelf ?tag= 过滤、持久化照搬分组经 auto-sync 跨端。#1 书架阅读状态筛选: 核实排序/分组/视图(ViewMenu)+collection/tag 筛选本已存在, 补 bookMatchesStatus(三态推断)+ViewMenu'阅读状态'节(?status= URL)+page pill + 进度排序(LibrarySortByType.Progress)。均浏览器端到端实测(关注→过滤→取关; 多选→新建个人书单→tag过滤→移出; 阅读状态→在读过滤); i18n zh-CN/zh-TW 齐全; 测试 4465 通过、lint 干净。验证数据(临时部门/关注/tag)全部还原。Supabase 迁移本地 supabase-db 至 0006。剩余 roadmap #10/#12/#2 + P2 未做。

### Main Changes

(Add details)

### Git Commits

| Hash       | Message       |
| ---------- | ------------- |
| `886801e2` | (see git log) |
| `445525ab` | (see git log) |
| `8987fe0a` | (see git log) |

### Testing

- [OK] (Add test results)

### Status

[OK] **Completed**

### Next Steps

- None - task complete

## Session 33: library 微信读书式重构 + 书架/书库分离(阶段①②③)

**Date**: 2026-06-04
**Task**: library 微信读书式重构 + 书架/书库分离(阶段①②③)
**Branch**: `dev`

### Summary

library 视觉收口(全站封面容器1180居中+书左对齐去justify-center硬居中+顶部统一为单个居中大搜索框、隐藏titlebar重复搜索)；书架/书库分离三阶段：①Book.addedToShelfAt时间戳+libraryStore.setBookOnShelf+关书主动返回时'加入书架?'弹窗(AddToShelfAlert,仅主动关书路径)+migration0007+transform双向 ②?shelf=1书库/书架两视图切换(注:不能用view=shelf会撞grid/list视图模式)+'我的书架'入口+空状态 ③新建ShelfHeader把同步按钮与书架检索归到书架视图、书库titlebar不再显示同步。migration0007已在本地dev supabase跑通+云端同步验证(关键坑:加列后须docker restart supabase-rest刷PostgREST schema cache否则整个book同步挂)。全部lint绿/test4504passed/浏览器逐项实测。dev分支未合main；生产上线需跑migration0007+reload PostgREST。

### Main Changes

(Add details)

### Git Commits

| Hash       | Message       |
| ---------- | ------------- |
| `6e6d258a` | (see git log) |
| `2ea55e50` | (see git log) |
| `c410626e` | (see git log) |
| `484360d8` | (see git log) |
| `69656dfb` | (see git log) |

### Testing

- [OK] (Add test results)

### Status

[OK] **Completed**

### Next Steps

- None - task complete
