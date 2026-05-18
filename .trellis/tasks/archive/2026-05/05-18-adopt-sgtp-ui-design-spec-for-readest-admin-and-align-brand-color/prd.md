# Adopt SGTP UI Design Spec for readest-admin and Align Brand Color

## Goal

把 `docs/sungrow_sgtp_ui_design_specification_v3.3_zh_final.md` 中的 SGTP B 端管理后台 UI 规范作为 `apps/readest-admin` 的官方设计规范沉淀到 `.trellis/spec/readest-admin/frontend/`，并把主 app `sungrow` 主题的主色校准到规范权威值 **`#FF9233`**。

后续 P1-3 Admin Web UI 开发将直接依据这套沉淀好的 spec 实现页面。

## Scope（已经和用户对齐）

- **方案 A**：仅 readest-admin 应用 SGTP 规范全套；主 app 仅同步主色（其他不改，保持阅读 App 原生体验）

## What I already know

### 来自规范文档（docs/sungrow_sgtp_ui_design_specification_v3.3_zh_final.md）

- 产品定位：B 端管理后台（列表/查询/新增/编辑/详情/抽屉/子表）
- 颜色系统：primary `#FF9233`、`#FFF7F0`（light）/`#F27300`（dark）；中性色 9 个；功能色 5 个
- 字体：中文系统默认 / 英文 Montserrat / 其他 Noto Sans；字号 7 档
- 间距：8pt grid，禁用 10/14/18/22px
- 按钮：填充/描边/文字 ×（迷你/小/中/大）×（默认/hover/active/disabled）
- 表格、表单控件（Input/Select/Checkbox/Switch/DatePicker/Radio/Textarea/Upload）有完整状态色规则
- CRUD 页面模式：新增/编辑/详情/子表抽屉
- "暂不定义"：empty/loading/error state、排序、表头筛选
- 兜底：未定义时按"最接近语义的已定义组件"，再不行用 Ant Design Vue 默认语义但视觉收敛到 token

### 来自代码勘察

- `apps/readest-admin/` 完全没有样式系统（无 tailwind / 无 daisyui / 无 globals.css），landing 是 inline style 的 ~25 行 SPA
- `apps/readest-app/src/styles/themes.ts:209` 是 sungrow 主题，主色 `#FF7F00`（错值，应为 `#FF9233`）
- `.trellis/spec/readest-admin/` 不存在；需要新建
- 现有 `.trellis/spec/readest-app/frontend/` 是一个范例（拆分多 md），admin 沿用同样组织方式

## Assumptions (validate during brainstorm)

- Admin UI 技术栈：**TailwindCSS + 自写组件**（手控 token 最贴近 SGTP 规范）；或 Tailwind + shadcn/ui；或 AntD React（最像规范但视觉默认值不匹配，要 override 多）—— 待 Q1 决定
- Spec 文件拆分：颜色 / 字体 / 间距 / 按钮 / 表格 / 表单控件 / CRUD 页面 / 操作流程 等多个 md，沿用 `.trellis/spec/readest-app/frontend/` 风格
- 主 app sungrow 主题：light primary `#FF7F00` → `#FF9233`；dark primary 同步用 tinycolor 派生（保持现有 generateDarkPalette 路径，不手写）
- 规范"暂不定义"项（empty/loading/error/排序/筛选）继承到 admin spec，由后续 P1-3 任务真要用到时再细化
- 不引入 Montserrat 字体加载（admin 当前页面极少，未上前先文字内容用系统字体；规范沉淀里记录约定）

## Open Questions

（全部已收敛，见 Decision）

## Requirements (evolving)

### MVP 必做

**Part 1：Spec 沉淀**（`.trellis/spec/readest-admin/frontend/`，**Q2=B 中等粒度 6-8 文件**）

- `index.md` —— 目录 + 全局原则（规范 §1-2, §17-19）
- `tokens.md` —— 颜色 / 字体 / 间距 / 圆角 / 阴影（规范 §3）
- `buttons-icons.md` —— 按钮 + 图标（规范 §6-7）
- `forms.md` —— 表单控件全部（规范 §9 Input/Select/Checkbox/Switch/DatePicker/Radio/Textarea/Upload）
- `tables.md` —— 表格规范 + 状态标签（规范 §8）
- `page-patterns.md` —— CRUD 页面模式 + 布局 + 表单分区（规范 §5, §10, §11）
- `workflow-rules.md` —— 字段校验 / 操作流程 / 权限状态 / 列表详情联动 / 默认操作集（规范 §12-16）
- `ai-generation.md` —— Claude Code 生成规则 + 兜底原则 + 暂不定义项（规范 §4, §17-19）

内容**忠实于 SGTP 原文**，不自行扩展未定义项；引用 token 值时直接抄规范的 hex。

**Part 2：主 app 主色校准**

- `apps/readest-app/src/styles/themes.ts:209` sungrow 主题：
  - light primary `#FF7F00` → **`#FF9233`**
  - dark primary `#FF9933` → **`#FFA859`**（**Q3=A**，SGTP 规范 hover 色复用，仍在规范色板内）
- 既有回归测试（断言 `#ff7f00` / oklch hue=52.5°）直接改到新 hex / 新 oklch（**Q4=A** 直接替换）

**Part 3：Admin Tailwind 基础设施 + 改 landing**（**Q1=A** Tailwind + 自写，**Q5=B** 改 landing）

- 在 `apps/readest-admin/` 装 TailwindCSS + postcss + autoprefixer
- `apps/readest-admin/tailwind.config.ts`：把 SGTP **全部颜色 / 字号 / 间距 / 圆角** token 全部录入（直接复用 `tokens.md` 的同一份 hex）
- `apps/readest-admin/src/app/globals.css`：tailwind directives + base styles（系统字体、全局背景 `#F2F4F8`）
- `apps/readest-admin/src/components/Button.tsx`：第一个原子组件（填充主按钮 + 描边次按钮，中尺寸，状态全套），作为后续 P1-3 写其他组件的范本
- 改 `apps/readest-admin/src/app/page.tsx` landing 用 Tailwind className + SGTP token + 新 Button 组件演示（保留原有 API 文档内容）
- 改 `apps/readest-admin/src/app/layout.tsx` 引入 globals.css

### MVP 不做

- Admin UI 其他真页面开发（CRUD 列表 / 表单 / 抽屉）—— 属 P1-3
- 字体资源（Montserrat / Noto Sans）加载 —— 系统字体顶上，Follow-up
- 图标库选型 —— P1-3 真用到再决定（候选 lucide-react / tabler-icons）
- 其他原子组件（Input / Select / Table / DatePicker 等）—— P1-3 按需补
- 主 app library/reader/settings 页面 SGTP 化（违反方案 A）
- 引入第三方 UI 库（AntD / shadcn / DaisyUI for admin）

## Acceptance Criteria

**Spec**

- [ ] `.trellis/spec/readest-admin/frontend/index.md` 存在，包含全 8 个子文件链接 + 全局原则摘要
- [ ] 8 个子规范文件全部存在，内容忠实于 SGTP 原文（hex 值、字号、间距、状态色逐项核对）
- [ ] `tokens.md` 列全 SGTP §3 的所有 token 名 + hex 值，命名跟 tailwind.config 一致（**单一可信源**）

**主 app 主色校准**

- [ ] `themes.ts:209` sungrow light primary = `#FF9233`，dark primary = `#FFA859`
- [ ] 相关测试断言更新到新 hex / 新 oklch（grep `#ff7f00` / `73.0393%.*52.5` 应无残留断言）

**Admin 基础设施**

- [ ] `apps/readest-admin/tailwind.config.ts` 包含 SGTP 全部颜色 / 字号 / 间距 / 圆角 token
- [ ] `apps/readest-admin/src/app/globals.css` 含 tailwind directives + 全局背景 `#F2F4F8`
- [ ] `apps/readest-admin/src/components/Button.tsx` 实现填充主按钮 + 描边次按钮（中尺寸 + 4 态：默认 / hover / active / disabled）
- [ ] Button 组件单测覆盖 4 态颜色 + 2 种类型
- [ ] landing 页（`page.tsx`）用 Tailwind className + 新 Button 渲染，浏览器实测视觉符合规范（背景 #F2F4F8 / 卡片白底 / 主按钮橙色 #FF9233）

**门禁**

- [ ] `pnpm lint` / `pnpm test`（含新增 admin Tailwind 编译）全绿
- [ ] 浏览器实测：主 app sungrow 主题主色更亮橙；admin landing 页符合 SGTP 视觉

## Definition of Done

参见 AC + pnpm verification 门禁。

## Decision (ADR-lite)

| 决策                    | 选择                                                                   | 理由                                                                                                                                                     |
| ----------------------- | ---------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Q1 Admin UI 技术栈      | **TailwindCSS + 自写组件**                                             | SGTP 规范每项 hex 都明确，任何第三方库的默认值都不匹配 → 都要 override；不如直接 Tailwind 手写让 token ↔ className 一一对应；跟主 app 同栈无额外学习成本 |
| Q2 Spec 拆分粒度        | **中等粒度（8 文件）**                                                 | 跟 `.trellis/spec/readest-app/frontend/` 结构对齐；tokens.md 单文件高频复用；AI sub-agent 按需 load 不全量噪音                                           |
| Q3 sungrow dark primary | **`#FFA859`**                                                          | 不发明新色 —— SGTP 规范的 hover 色复用为暗色 primary；暗背景下比 light primary 更亮（UI 设计惯例）                                                       |
| Q4 测试断言更新         | **直接改到新值**                                                       | 干净一对一替换；不会有人回 `#FF7F00`，noise-free                                                                                                         |
| Q5 landing 顺手改       | **改成 SGTP 最小演示**                                                 | 装了 Tailwind 不消费就浪费；token 在浏览器真跑通验证；给 P1-3 留个对照样本                                                                               |
| 单一可信源              | **token hex 写一份**：spec/tokens.md ↔ tailwind.config.ts 数值完全一致 | 跟前几次任务的 cross-layer guide 一致；改主色一处生效                                                                                                    |

## Out of Scope

- 见 "MVP 不做"
- favicon/logo/PWA icon（之前任务的 follow-up）
- 内部 package/crate 重命名（之前任务的 follow-up）
- Montserrat / Noto Sans 字体加载（系统字体顶上，待 P1-3 字体策略）

## Technical Notes

- SGTP 规范源文档：`docs/sungrow_sgtp_ui_design_specification_v3.3_zh_final.md`
- 主色校准点：`apps/readest-app/src/styles/themes.ts:209`
- 测试基线（可能要改）：grep `FF7F00` / `ff7f00` / `73.0393%.*52.5` 全仓
- 现有 spec 拆分参考：`.trellis/spec/readest-app/frontend/`（index + component-guidelines + state-management + type-safety + quality-guidelines + directory-structure + hook-guidelines）
