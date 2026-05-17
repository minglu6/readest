# Add SUNGROW Orange Theme as Default

## 背景

参考 SUNGROW 集团 BPM 系统 (https://bpmtest.sungrow.cn/) 的品牌视觉语言，把橙色品牌色作为 Readest 的一个内置主题接入主题切换器，并设为非 e-ink 设备下的默认色板。

不改信息架构、不改布局、不引入左边栏。只在现有 DaisyUI 主题体系内增加一项 `sungrow`，让 Readest 启动后的默认视觉与 SUNGROW 品牌一致。

## 目标

1. Readest 内置主题列表 (`Settings → 阅读 → 主题`) 中出现 "SUNGROW" 选项。
2. 首次安装/未设过 `localStorage.themeColor` 的用户进入应用，默认看到橙色品牌主题。
3. E-ink 设备 (`window.__READEST_IS_EINK === true`) 仍默认 `contrast`，不退化体验。
4. 11 套已有主题保留不动，已设过偏好的用户不被覆盖。

## 非目标

- 不修改 library 顶部栏、书架卡片样式、reader 视图布局。
- 不引入左侧导航/边栏。
- 不改字体（仍 Inter）。
- 不动 SUNGROW 商标 / logo 资源。

## 设计细节

### 配色

参考 BPM 截图取色：

| 角色                      | Light     | Dark      |
| ------------------------- | --------- | --------- |
| 主色 primary (SUNGROW 橙) | `#FF7F00` | `#FF9933` |
| 背景 bg                   | `#FFFFFF` | `#1F1F1F` |
| 前景 fg                   | `#262626` | `#E5E5E5` |

`base-200/300/neutral/secondary/accent` 全部走 `themes.ts` 现有的 `generateLightPalette` / `generateDarkPalette` 自动派生，不手写。

### 改动文件

1. **`apps/readest-app/src/styles/themes.ts`**
   - 在 `themes` 数组末尾新增一项 `{ name: 'sungrow', label: _('SUNGROW'), colors: {...} }`。
   - i18n key `'SUNGROW'` 通过 `_()` stub 标记，后续 i18next-scanner 自动收集。

2. **`apps/readest-app/src/store/themeStore.ts`** (line 55)
   - 把 `const defaultColor = window.__READEST_IS_EINK ? 'contrast' : 'default'`
   - 改成 `const defaultColor = window.__READEST_IS_EINK ? 'contrast' : 'sungrow'`
   - line 58 fallback `return 'default'` 保留（用作 SSR/极端兜底）。

3. **`apps/readest-app/src/__tests__/`**
   - 加一个针对 `themeStore` 初始化逻辑的单元测试：
     - e-ink 标志置 true → 默认 `contrast`
     - e-ink 标志置 false 且 localStorage 空 → 默认 `sungrow`
     - localStorage 有值 → 用户值优先

### E-ink 兼容性

不引入新组件，不引入新样式类，复用现有 `[data-eink='true']` 规则即可。`sungrow` 主题在 e-ink 设备上也能选，但由于 e-ink 默认 `contrast`，普通用户无感知。

### i18n

仅新增一个英文 key `'SUNGROW'`，无需翻译（专有品牌名）；其他语言文件由 i18next-scanner 自动同步占位，后续走 `/i18n` 流程或保持英文显示。

## 验收标准

- [ ] `pnpm test` 通过，包含新增的 themeStore 默认值测试。
- [ ] `pnpm lint` 通过。
- [ ] `pnpm dev-web` 启动后清空 localStorage 刷新，library 页面顶栏图标、设置中的强调色、按钮 hover 等均显示为 SUNGROW 橙。
- [ ] 在 Settings → Reading → Theme 中能切换到 SUNGROW，再切换回 Default 工作正常。
- [ ] E-ink 模拟（Settings → Misc → E-ink Mode）下，仍默认 `contrast` 黑白主题，不被橙色覆盖。
- [ ] Dark mode 下橙色变成更柔和的 `#FF9933`，文字对比度可读。

## 风险与回滚

- **风险**：橙色对深色主题文字对比度需视觉确认。dev 启动后用 Chrome devtools 看一眼即可，必要时微调 dark primary。
- **回滚**：单 commit，回退只需 revert 该 commit；用户已设过 localStorage 的偏好不受影响。

## 估时

1.5-2 小时（含测试、dev 视觉确认、lint）。
