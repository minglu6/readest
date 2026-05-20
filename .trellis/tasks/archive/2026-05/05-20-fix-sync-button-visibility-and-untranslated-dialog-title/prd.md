# 修 SyncButton 视觉可识别度 + 补齐 zh-CN 缺翻译

## Goal

浏览器实测发现两个问题：(1) 上次任务的 SyncButton 渲染了但用户找不到 —— 它是 24×24 纯图标，跟旁边 3 个图标按钮（选择书籍/查看菜单/设置菜单）无视觉差，用户原话"没有出现你说的头部按钮"；(2) zh-CN 翻译漏了 28 个 key（全部包含 "SunReader" 品牌词，是 readest rebrand 后没补的），其中 "About SunReader" 字面 `__STRING_NOT_TRANSLATED__` 现在以 dialog title 形式裸露在 UI 上。本任务修这两个。

## What I already know

### Bug 1：SyncButton 不显眼

- 浏览器实测：
  - 位置 x=1796 y=12（toolbar 最右）
  - 尺寸 24×24 px
  - 内容只有 MdSync svg，无文字
  - aria-label / title = "从未同步"（仅 hover 才显示）
- 旁边其他 toolbar 按钮也都是 24×24 纯图标（选择书籍 / 查看菜单 / 设置菜单），视觉无差
- 用户的核心抱怨：找不到这个按钮 —— **UX 问题，不是渲染 bug**

### Bug 2：zh-CN 漏翻译 28 个 key

```bash
$ grep -c "__STRING_NOT_TRANSLATED__" apps/readest-app/public/locales/zh-CN/translation.json
28
```

全部是包含 "SunReader" 品牌词的 key（"About SunReader" / "Sign in to continue to SunReader" / "Sign in with iSungrow" 等）。这批 key 是从 readest → sunreader 改名时引入的，translator 没补 zh-CN。

`About SunReader` 这个 key 当前在 UI 显示为字面 `__STRING_NOT_TRANSLATED__`，用户看到一个 dialog 标题是这个字符串。

### 实测代码点

- `SyncButton.tsx`（上次任务新建）：当前 `<button>` 只包含一个 `<MdSync>`，className `exclude-title-bar-mousedown touch-target flex h-6 min-h-6 w-6 items-center justify-center !bg-transparent p-0 cursor-pointer`
- `LibraryHeader.tsx` 调用点：`<SyncButton onPullLibrary={onPullLibrary} />` 占据原 Import Books 下拉的位置
- 28 个 zh-CN 缺翻译都在 `apps/readest-app/public/locales/zh-CN/translation.json`

## Assumptions (temporary)

- SyncButton 视觉强化最简方案：button 内 inline 显示 dayjs 相对时间（"从未同步" / "刚刚同步" / "5 分钟前"），保留 icon + 加文字标签。
- 28 个 zh-CN key 一次性补全，避免遗留半成品。
- 翻译用最自然的中文（用户母语 zh-CN），保留品牌名 SunReader 不翻（已是品牌专有名词）。

## Open Questions

无（用户授权按推荐策略走，已无 blocking 决策点）。

## Requirements

### SyncButton 视觉强化

- button 内容：`<MdSync icon> <span>{label}</span>`，label 为 `dayjs(lastSyncedAtBooks).fromNow()` 或 "从未同步"。
- 尺寸调整：从 24×24 改为高度 24px + 宽度自适应（auto），有 padding。
- 视觉与其他 toolbar 按钮区分：保持 `!bg-transparent` 但加上 `gap-1.5` 让 icon 和 text 分开，文字用 `text-sm` 小字。
- syncing 时：icon 旋转 + 文字保持显示（不变成 spinner-only）。
- 点击行为不变：`onPullLibrary(true, true)`。

### zh-CN 翻译补齐

- 把 28 个 `__STRING_NOT_TRANSLATED__` 全替换成自然中文翻译。
- 品牌名 "SunReader" 不翻（保持英文）。"iSungrow" / "SUNGROW" 同样保留品牌名。
- 不引入 backwards-compat 残留。

### Out of Scope

- Bookshelf 内 grid 显示空白（pre-existing 问题，跟上次 fix-library-race 任务相关，需另起任务）
- 其他 locale（zh-TW / 其他）的同步翻译（zh-CN 是当前部署主语言，先保证它）
- 修改翻译协议 / 提取流程

## Acceptance Criteria

- [ ] **AC-1 SyncButton 可识别**：浏览器实测页面顶部能看到带文字的 sync 按钮（如"从未同步" / "5 分钟前"），跟旁边纯图标按钮视觉明显区分。
- [ ] **AC-2 点击仍触发同步**：实测点击后 server log 出现 `GET /api/sync?since=0&type=books`。
- [ ] **AC-3 syncing 状态可见**：测试时 icon 转 + 文字仍显示（不缩成 spinner-only）。
- [ ] **AC-4 zh-CN 0 个 placeholder**：`grep -c "__STRING_NOT_TRANSLATED__" zh-CN/translation.json` 返回 0。
- [ ] **AC-5 About SunReader dialog**：实测在浏览器打开 About dialog，title 显示 "关于 SunReader"（不再 placeholder）。
- [ ] **AC-6 happy path**：登录流程其他 UI 不受影响（手测）。
- [ ] **AC-7 单测覆盖**：SyncButton 渲染带文字 + dayjs 相对时间 + syncing spin。

## Definition of Done

- 所有 AC 满足。
- **Sub-agent 完成代码改动后，我（主 session）必须用 chrome 工具去浏览器实测：导航到 localhost:8081 → 截图 / DOM 验证 → 点击 sync 按钮 → 验证 server log → 看 About dialog title。**
- lint / typecheck / 测试全过。

## Technical Approach

### SyncButton 改造

`apps/readest-app/src/app/library/components/SyncButton.tsx`:

```tsx
export const SyncButton: React.FC<SyncButtonProps> = ({ onPullLibrary }) => {
  const _ = useTranslation();
  const isSyncing = useLibraryStore((s) => s.isSyncing);
  const lastSyncedAt = useSettingsStore((s) => s.settings.lastSyncedAtBooks);
  const label = lastSyncedAt
    ? _('Synced {{time}}', { time: dayjs(lastSyncedAt).fromNow() })
    : _('Never synced');
  return (
    <button
      title={label}
      aria-label={label}
      onClick={() => onPullLibrary(true, true)}
      disabled={isSyncing}
      className='exclude-title-bar-mousedown touch-target flex h-6 min-h-6 cursor-pointer items-center justify-center gap-1.5 !bg-transparent px-2 text-sm'
    >
      <MdSync className={clsx('m-0.5 h-5 w-5', isSyncing && 'animate-reverse-spin')} />
      <span className='hidden sm:inline'>{label}</span>
    </button>
  );
};
```

关键改动：

- `width: 24px → auto`（让文字撑开）
- 加 `<span>` 显示 label，移动端隐藏（`hidden sm:inline`）以省空间
- `gap-1.5` 让 icon 和文字间距合理
- Tooltip 保留（hover 仍可见完整 label）

### zh-CN 翻译补齐

直接编辑 `apps/readest-app/public/locales/zh-CN/translation.json`，把 28 个 `"__STRING_NOT_TRANSLATED__"` value 全替换成自然中文。

翻译对照（示例）：

- `"About SunReader"` → `"关于 SunReader"`
- `"Sign in with iSungrow"` → `"使用 iSungrow 登录"`
- `"Completing sign-in..."` → `"正在完成登录..."`
- `"Sign-in failed. Redirecting..."` → `"登录失败，正在跳转..."`
- `"SunReader"` → `"SunReader"`（品牌不翻）
- `"Sign in to continue to SunReader"` → `"登录以继续使用 SunReader"`
- `"You will be redirected to the iSungrow SSO portal."` → `"将跳转到 iSungrow SSO 登录页。"`
- `"Require a 4-digit PIN to open SunReader"` → `"打开 SunReader 时需要 4 位 PIN 码"`
- 等等

Sub-agent 实现时给所有 28 个 key 写自然中文翻译，保留品牌专有名词。

### 主 session 浏览器实测义务（铁律）

Sub-agent 跑完后，**主 session（这边）** 必须：

1. `mcp__claude-in-chrome__navigate('http://localhost:8081/library')`
2. `sleep 5` 让 hydration
3. JS check：sync button 内 innerText 是否包含相对时间字符串
4. JS click sync button + 等几秒 + 检查 server log 是否有 `/api/sync` 200 + button label 是否更新
5. JS 检查页面所有 `__STRING_NOT_TRANSLATED__` 是否为 0
6. 截屏给用户（用 SendUserFile 如果工具支持）

只有这些都通过才能回报"完成"。

## Decision (ADR-lite)

**Context**: 上次任务的 SyncButton 实现"语法上对了"但 UX 没验证 —— 24×24 纯图标用户视觉认不出。同时 zh-CN 漏翻 28 个 key 暴露 `__STRING_NOT_TRANSLATED__` 字面到 UI。两者都是因为我跳过了浏览器实测就报告完成。

**Decision**:

- SyncButton 加文字标签 + 显示 last-synced 相对时间（最直接的"用户能看到状态"信号）
- 一次性补全 zh-CN 的 28 个缺翻译
- 主 session 完成 sub-agent dispatch 后**必须** chrome 工具实测才能回报

**Consequences**:

- ✅ 用户能一眼看到"同步按钮 + 状态时间"
- ✅ zh-CN 用户看不到任何 placeholder 泄漏
- ✅ 给自己定了"实测义务"，避免反复"代码改完就停"的失败模式
- ⚠️ SyncButton 占的 toolbar 空间稍多（带文字），移动端隐藏文字（仅 icon + tooltip）
- ⚠️ 翻译质量靠 sub-agent，可能不完美；后续如有 polish 再做

## Technical Notes

- 已写入记忆 `core://agent/my_user/claim_ui_done_only_after_visual_browser_verification`：UI 改动报告完成前必须浏览器实测
- 关键文件：
  - `apps/readest-app/src/app/library/components/SyncButton.tsx`
  - `apps/readest-app/public/locales/zh-CN/translation.json`
  - `apps/readest-app/src/__tests__/app/library/components/SyncButton.test.tsx`（已有，扩展）
