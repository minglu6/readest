# Workspace Index - luming

> Journal tracking for AI development sessions.

---

## Current Status

<!-- @@@auto:current-status -->

- **Active File**: `journal-1.md`
- **Total Sessions**: 33
- **Last Active**: 2026-06-04
<!-- @@@/auto:current-status -->

---

## Active Documents

<!-- @@@auto:active-documents -->

| File           | Lines | Status |
| -------------- | ----- | ------ |
| `journal-1.md` | ~1103 | Active |

<!-- @@@/auto:active-documents -->

---

## Session History

<!-- @@@auto:session-history -->

| #   | Date       | Title                                                                                                 | Commits                                                                                                                                                                                                                                                                                        | Branch |
| --- | ---------- | ----------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| 33  | 2026-06-04 | library 微信读书式重构 + 书架/书库分离(阶段①②③)                                                       | `6e6d258a`, `2ea55e50`, `c410626e`, `484360d8`, `69656dfb`                                                                                                                                                                                                                                     | `dev`  |
| 32  | 2026-06-04 | 用户端书单(收藏管理员书单+个人书单tags) + 书架阅读状态筛选 (竞品 roadmap #4/#1)                       | `886801e2`, `445525ab`, `8987fe0a`                                                                                                                                                                                                                                                             | `dev`  |
| 31  | 2026-06-04 | 微信读书式平台升级 + 竞品调研落地(封面/书单/发现区/排行榜/策展权限)                                   | `7c3adaff`, `5a3e88c5`, `7fac4cae`, `7a7f0a89`, `aaae1f9d`, `0263ac44`, `4c537fcb`, `fa70cefa`, `40c6a557`, `270094b5`, `54065739`, `d8f31425`, `2735d840`, `ad71e180`, `1fb95cb9`, `1e236005`, `b5727305`, `ad4b846d`, `9eae1226`, `d3025a77`, `b4a422d3`, `210a2920`, `4bbe7806`, `4aa9a6d5` | `dev`  |
| 30  | 2026-05-21 | P6 桥接 admin binary 到 user download（plan B 完整闭环）                                              | `904446e5`                                                                                                                                                                                                                                                                                     | `dev`  |
| 29  | 2026-05-21 | P5 cron config + 结构化日志 + sync-stats endpoint（Plan B 完整 initiative ship）                      | `2abbc85a`                                                                                                                                                                                                                                                                                     | `dev`  |
| 28  | 2026-05-21 | P4 sync 完整生命周期：delete/update propagation + 新 user backfill                                    | `9e676ce1`                                                                                                                                                                                                                                                                                     | `dev`  |
| 27  | 2026-05-21 | P3 admin books fire-and-forget sync trigger（方案 B MVP 完成）                                        | `f13d6d9d`                                                                                                                                                                                                                                                                                     | `dev`  |
| 26  | 2026-05-21 | P2 sync worker core: fan-out admin→Supabase + sync_log + DLQ + cron                                   | `82b26cad`                                                                                                                                                                                                                                                                                     | `dev`  |
| 25  | 2026-05-21 | P1 user_registry: table + self-report endpoint（方案 B Phase 1）                                      | `b50c20f2`                                                                                                                                                                                                                                                                                     | `dev`  |
| 24  | 2026-05-21 | Architecture proposal: admin → Supabase books sync worker (方案 B + 决策拍板)                         | -                                                                                                                                                                                                                                                                                              | `dev`  |
| 23  | 2026-05-21 | 调查：admin 上传 vs user sync 是两套独立 DB 完全无桥（架构 bug）                                      | -                                                                                                                                                                                                                                                                                              | `dev`  |
| 22  | 2026-05-21 | 修 VirtuosoGrid 不渲染：升级 4.18.7 + initialItemCount 绕过 React 19 + Turbopack measurement deadlock | `1ea1daca`                                                                                                                                                                                                                                                                                     | `dev`  |
| 21  | 2026-05-21 | 诊断：书架 grid 不渲染（VirtuosoGrid × React 19 兼容性 + admin 关联问题）                             | -                                                                                                                                                                                                                                                                                              | `dev`  |
| 20  | 2026-05-20 | 修 SyncButton 视觉可识别度 + 补齐 28 个 zh-CN 翻译                                                    | `f45ebb2d`                                                                                                                                                                                                                                                                                     | `dev`  |
| 19  | 2026-05-20 | 用户端 readonly 模式：sync toolbar 按钮 + on-demand download + 屏蔽全部上传入口                       | `66107440`                                                                                                                                                                                                                                                                                     | `dev`  |
| 18  | 2026-05-20 | 补齐 logout 清理：sync cursors + lastOpenBooks + reader URL guard                                     | `544ddda2`                                                                                                                                                                                                                                                                                     | `dev`  |
| 17  | 2026-05-20 | XPointer→CFI fail-open：修 KOReader 进度同步 dev overlay 误报                                         | `84cce6b7`                                                                                                                                                                                                                                                                                     | `dev`  |
| 16  | 2026-05-19 | 禁导出 + 阅读水印：UI/服务双拦截 + WatermarkOverlay                                                   | `042773cf`                                                                                                                                                                                                                                                                                     | `dev`  |
| 15  | 2026-05-19 | 登出清缓存 + 回 /auth：修 library 仍可见旧用户书                                                      | `b250cb8b`                                                                                                                                                                                                                                                                                     | `dev`  |
| 14  | 2026-05-19 | P0-1 iSungrow SSO integration for SunReader Admin                                                     | `8e196d70`, `a6fbdfbb`                                                                                                                                                                                                                                                                         | `dev`  |
| 13  | 2026-05-18 | P1-3a smoke test + UserSwitcher fallback fix                                                          | `9c7d5fab`                                                                                                                                                                                                                                                                                     | `dev`  |
| 12  | 2026-05-18 | P1-3a Admin CRUD UI + bootstrap spec + SSO dev-origin fix                                             | `f39a0860`, `2c1fb98d`, `04096a4f`, `f0a4d72f`, `b305643e`, `5faa943b`                                                                                                                                                                                                                         | `dev`  |
| 11  | 2026-05-18 | Rebrand readest-admin to SunReader Admin (spillover)                                                  | `f4651b46`                                                                                                                                                                                                                                                                                     | `dev`  |
| 10  | 2026-05-18 | Admin Books List Page + 6 SGTP Atoms + Business Glossary                                              | `c0a84421`                                                                                                                                                                                                                                                                                     | `dev`  |
| 9   | 2026-05-18 | Adopt SGTP UI Design Spec + Align Sungrow Primary                                                     | `cdd06369`                                                                                                                                                                                                                                                                                     | `dev`  |
| 8   | 2026-05-18 | Rebrand to SunReader + Gate Native Downloads                                                          | `cec2cd11`                                                                                                                                                                                                                                                                                     | `dev`  |
| 7   | 2026-05-18 | Backend Skeleton for Company Library (P0-2)                                                           | `b7fa8665`                                                                                                                                                                                                                                                                                     | `dev`  |
| 6   | 2026-05-17 | Add SUNGROW Orange Theme as Default                                                                   | `7bda7ac4`                                                                                                                                                                                                                                                                                     | `dev`  |
| 5   | 2026-05-16 | Drop 11 orphan deps after PR3 cleanup                                                                 | `4431eab3`                                                                                                                                                                                                                                                                                     | `dev`  |
| 4   | 2026-05-16 | Idempotent cloud delete + dropped-promise await fix                                                   | `14ff39b9`                                                                                                                                                                                                                                                                                     | `dev`  |
| 3   | 2026-05-16 | PDF outline 目录跳转 fix + PR2/PR3 lint 残留清理                                                      | `c42397de`, `2e05bd15`                                                                                                                                                                                                                                                                         | `dev`  |
| 2   | 2026-05-16 | SSO Identity 替换 Supabase Auth (PR1+PR2+PR3 全完成)                                                  | `48ace3ee`, `c3383d4b`, `4f380b60`, `b3d5118a`, `2bab3e08`, `02a48a5f`, `6325f521`                                                                                                                                                                                                             | `dev`  |
| 1   | 2026-05-13 | iSungrow SSO 接入完整迁移：AuthProvider 抽象 + Mock/Sungrow 双 Provider + BFF                         | `ed465c96`, `558887e9`, `0e7327a3`, `59975116`, `004e0be5`                                                                                                                                                                                                                                     | `dev`  |

<!-- @@@/auto:session-history -->

---

## Notes

- Sessions are appended to journal files
- New journal file created when current exceeds 2000 lines
- Use `add_session.py` to record sessions
