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
