# Rebrand readest-admin to SunReader Admin

## Goal

把 `apps/readest-admin` 中所有用户可见的"Readest Admin"改为"SunReader Admin"，对齐 Session 8 / `cec2cd11` 的 SunReader rebrand 工作（那次任务 scope 仅含 `apps/readest-app`，admin 这部分是已记录的 follow-up）。

## Context

Session 10 实测时发现：admin landing 页 / HTML `<title>` 仍显示 "Readest Admin"。这是上次 rebrand 任务的 spillover，已在那次 follow-up 列表登记。

## Scope（5 处替换）

| 位置                                      | 类型                                          | 改成                                             |
| ----------------------------------------- | --------------------------------------------- | ------------------------------------------------ |
| `apps/readest-admin/src/app/layout.tsx:5` | `metadata.title`                              | `'SunReader Admin'`                              |
| `apps/readest-admin/src/app/page.tsx:21`  | h1 landing 标题                               | `SunReader Admin`                                |
| `apps/readest-admin/src/libs/opds.ts:6`   | 代码注释（"mirror the Readest client types"） | 改为 SunReader client types（保持跨 app 一致性） |
| `apps/readest-admin/README.md:95`         | "Subscribing from a Readest client"           | "Subscribing from a SunReader client"            |
| `apps/readest-admin/README.md:97`         | "Use Readest's "Add OPDS catalog"..."         | "Use SunReader's..."                             |

**不改**：

- `@readest/readest-admin` package name（pnpm workspace 内部 id）—— 跟主 app 一样不动技术标识
- `metadata.description` `'Sungrow enterprise library admin backend'` —— 已经是 SUNGROW 集团语境，无 Readest 残留

## Requirements

### MVP 必做

- 5 处替换（见 Scope 表）
- 既有断言"Readest"字符串的测试（如有）同步改 SunReader

### MVP 不做

- favicon / logo / PWA icon —— 同上次 rebrand 任务的 Follow-up
- `@readest/*` 内部包名重命名
- 域名 / GitHub repo URL

## Acceptance Criteria

- [ ] 浏览器 `localhost:3001/` HTML `<title>` 显示 "SunReader Admin"
- [ ] Landing 页 h1 显示 "SunReader Admin"
- [ ] README 中 "Readest client" 提及替换为 "SunReader client"
- [ ] `opds.ts` 注释更新
- [ ] `grep -rn "Readest" apps/readest-admin/src/ apps/readest-admin/README.md` 应只剩内部技术标识引用（无用户可见 / 文档残留）
- [ ] `pnpm --filter @readest/readest-admin test` 全绿
- [ ] `pnpm --filter @readest/readest-admin lint` 全绿
- [ ] 浏览器实测刷新 `localhost:3001/` 看到新标题

## Definition of Done

- Tests updated 若有
- `pnpm test` / `pnpm lint` 全绿
- 浏览器实测确认

## Out of Scope

参见 "MVP 不做"。

## Technical Notes

- 上次 rebrand commit `cec2cd11`（Session 8）已处理 readest-app；本任务是 follow-up
- 不引入 SunReader 拼写变体（中间 R 大写：SunReader）
