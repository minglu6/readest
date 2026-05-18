# Rebrand to SunReader and Disable Native Client Downloads

## Goal

把当前用户可见的品牌从 **Readest** 改为 **SunReader**，同时屏蔽"下载客户端"入口（mac/windows/iOS/Android installer），让 web 版成为唯一对外形态。

这是企业部署形态对齐：SunReader 作为阳光电源企业资料库的官方品牌名，且当前阶段仅通过浏览器（含未来 SSO + 企业 OPDS 库）使用，不发放桌面/移动 native 包。

## What I already know

### 来自用户对齐

- 品牌名替换：Readest → SunReader
- 客户端下载暂时屏蔽（"目前只支持网页阅读功能"）
- "暂时"暗示未来可能恢复 → 屏蔽方式要可回退

### 来自代码勘察

- `Readest` 字符串在 `apps/readest-app/src/` 出现 **94 次 / 42 文件**
- 品牌组件：`src/components/landing/BrandHeader.tsx`、`PageFooter.tsx`、`AboutWindow.tsx`、`SupportLinks.tsx`、`UpdaterWindow.tsx`
- 登录页 `src/app/auth/page.tsx` 有 "Readest" + "Sign in to continue to Readest"
- HTML 头标题：`src/app/layout.tsx` 含 metadata
- i18n 用 key-as-content 风格（英文 key 就是显示文本，中文/其他语种通过 i18next-scanner 生成翻译文件）
- 内部技术标识在 `package.json` 等地方仍叫 `@readest/readest-app`、Rust crate `Readest`、`@readest/turso-database-*` 私有包

## Assumptions (to validate during brainstorm)

- 仅替换用户可见的品牌名（UI / 网页 title / HTML metadata / 图标 alt 文本等），不改内部技术标识（package name / Rust crate / build identifier / monorepo 内部依赖）
- 客户端下载屏蔽走"隐藏入口" + "feature flag" 路径，不删代码 / 不删路由，方便未来一键恢复
- favicon / logo 图形资源是否换待定（用户给图就换，没给就先用文字"SunReader"占位）
- 域名、外链（如 readest.com / GitHub repo URL）是否改待定

## Open Questions

（全部已收敛，见 Decision）

## Requirements (evolving)

### MVP 必做

- **品牌名拼写统一**：**SunReader**（中间 R 大写，全文件统一）
- UI 文字所有 source 代码里的 `_('Readest')` → `_('SunReader')`（含 layout title、登录页、关于页、设置菜单、Footer、updater 文案等用户可见处）
- HTML metadata：`apps/readest-app/src/app/layout.tsx` 中 `<title>` / `description` / `openGraph` 等元信息
- PWA manifest：`public/manifest.json`（或对应位置）`name` / `short_name` 改 SunReader
- 不改：i18n locale 翻译文件（让 key-as-content fallback 自动顶上，中文 UI 也会显示 SunReader）→ 进 Follow-up
- **Feature flag `ENABLE_NATIVE_DOWNLOADS = false`** 屏蔽以下入口（保留代码、可一行恢复）：
  - landing 页 / Footer 的 mac/windows/iOS 下载按钮
  - 设置菜单里 "下载 Readest" / "Download Readest" 项
  - About window 中的下载链接
  - UpdaterWindow 自动检查更新弹窗
- flag 放 `apps/readest-app/src/services/constants.ts`（或现有 feature-flag 文件），未来可演进为按用户角色判断
- 完整保留 native 客户端代码（Tauri/iOS/Android）与 CI build pipeline，仅屏蔽 web 端入口

### MVP 不做

- Logo / favicon / PWA icon 视觉资源替换 → Follow-up
- 内部 package / crate / build identifier 重命名（`@readest/readest-app`、Rust crate `Readest`、`@readest/turso-database-*` 保留）
- 域名 / GitHub repo URL 修改
- i18n locale 翻译文件 sed 批量替换 → Follow-up
- 删除 Tauri / 移动端 build pipeline

## Follow-up（本次不做，单独记录）

| 项                                             | 说明                                                                                                                       | 何时考虑                                   |
| ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ |
| Logo / favicon / PWA icon 替换                 | 等设计部门出图后替换 `public/icons/`、`favicon.ico`、PWA icon                                                              | 设计资源就绪时                             |
| i18n locale 翻译文件批量替换                   | 全语种 `apps/readest-app/src/i18n/locales/**` 里残留的 "Readest" → "SunReader" sed 批量替换 + 跑 scanner 清理 orphaned key | 短期靠 fallback 不影响显示；正式发布前清理 |
| Tauri bundle / Rust crate / npm 私服包名重命名 | 完全 fork 形态需要（影响 desktop 客户端升级链路、CI、npm 引用）                                                            | 真要发布企业版 native 客户端时             |

## Acceptance Criteria

- [ ] 浏览器地址栏 / tab title 显示 "SunReader"
- [ ] 登录页 ("Sign in to continue to SunReader") / 关于页 / 设置菜单 / Footer 等用户可见位置全部显示 "SunReader"
- [ ] 中文 UI 下也显示 "SunReader"（key-as-content fallback 验证）
- [ ] PWA manifest `name` / `short_name` 为 SunReader（添加到主屏幕显示 SunReader）
- [ ] **Feature flag 默认 false 时**：
  - landing 页 / Footer 的 native 下载按钮不出现
  - 设置菜单无 "下载 Readest" 项
  - About window 无下载链接
  - UpdaterWindow 不主动弹自动更新提示
- [ ] **Feature flag 改 true 后**（验证可恢复性）：所有上述入口恢复显示
- [ ] `pnpm lint` / `pnpm test` 全绿（含已有断言 "Readest" 字符串的测试同步改 "SunReader"）
- [ ] `pnpm i18next-scanner`（或项目对应命令）不报错
- [ ] 浏览器实际跑一遍 library / reader / settings / auth / about 页面，肉眼确认无 "Readest" 字样（视觉资源 favicon/logo 除外，这些进 Follow-up）

## Definition of Done

- Tests updated（如有断言 "Readest" 字符串的测试要同步改）
- `pnpm lint` / typecheck CI 绿
- 浏览器人工巡检主要页面（library / reader / settings / auth / about）

## Decision (ADR-lite)

| 决策点                  | 选择                                                               | 理由                                                                                                        |
| ----------------------- | ------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------- |
| 品牌名拼写              | **SunReader**（中间 R 大写）                                       | 用户明确指定，全文件统一                                                                                    |
| Q1 替换边界             | **C：UI + HTML metadata + PWA manifest**，不动内部技术标识         | 用户关注点在"当前页面"；内部 package/crate 重命名属于完全 fork，影响 Tauri 升级链路、CI、npm 引用，本次不做 |
| Q2 下载入口屏蔽         | **Feature flag `ENABLE_NATIVE_DOWNLOADS = false`**                 | 用户原话"暂时屏蔽 + 后续可能恢复"完全契合 flag 语义；单一开关、统一控制；未来可演进为按角色判断             |
| Q3 视觉资源             | **不动**，favicon/logo/PWA icon 全保留 Readest 原样                | 设计资源未就绪；favicon 不换无产品损失；进 Follow-up                                                        |
| Q4 i18n locale 翻译文件 | **不主动 sed**，只改 source 代码 `_('Readest')` → `_('SunReader')` | key-as-content fallback 保证中文 UI 也显示 SunReader；正式发布前再清理 locale 残留                          |

## Out of Scope

参见 "MVP 不做" 与 "Follow-up"。

## Technical Notes

- 品牌组件入口：`apps/readest-app/src/components/landing/BrandHeader.tsx` / `PageFooter.tsx` / `AboutWindow.tsx`
- 登录页：`apps/readest-app/src/app/auth/page.tsx`（"Sign in to continue to Readest"）
- 设置菜单：`apps/readest-app/src/app/library/components/SettingsMenu.tsx`（含 "下载 Readest"）
- 自动更新器：`apps/readest-app/src/components/UpdaterWindow.tsx`
- HTML metadata：`apps/readest-app/src/app/layout.tsx`
- i18n 用 key-as-content（详见 `apps/readest-app/docs/i18n.md`）
