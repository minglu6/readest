# 修复 PR2/PR3 遗留的 5 个 type errors 阻塞 pre-push

## Goal

PR2 (`02a48a5f`) + PR3 (`6325f521`) 之前 push 成功（pre-push hook 当时没卡），但**当前 dev branch 上的 lint (tsgo)** 报 5 个 type errors，使后续 push 全部被 pre-push hook 拒绝（包括正常的 trellis archive / journal / submodule pointer commit）。这是必须修的 blocker——dev branch 上其他人/CI 拉下来 lint 也不绿。

## 5 个 type errors

| #   | 文件:行                                                    | 错误                                                              | 类别                           |
| --- | ---------------------------------------------------------- | ----------------------------------------------------------------- | ------------------------------ |
| 1   | `__tests__/services/command-registry-extended.test.ts:181` | `'AI'` 跟 `SettingsPanelType \| undefined` 无 overlap             | PR3 删 AI 不彻底（test）       |
| 2   | `pages/api/storage/download.ts:91`                         | TS2589 type instantiation excessively deep                        | PR2/PR3 用 `scopeToUser` 触发  |
| 3   | `pages/api/sync.ts:75`                                     | TS2589 同上                                                       | PR2 用 `scopeToUser` 触发      |
| 4   | `services/commandRegistry.ts:156`                          | `Record<SettingsPanelType, IconType>` 字面量有 `AI` 但 union 里没 | PR3 删 AI 不彻底（icon map）   |
| 5   | `services/commandRegistry.ts:717`                          | `createSettingsItem(def, 'AI')` 'AI' 不在 SettingsPanelType       | PR3 删 AI 不彻底（panel loop） |

## 已知 fact

- `SettingsPanelType` (`src/components/settings/SettingsDialog.tsx:36-44`) 已经去掉了 `'AI'`，目前只剩 `'Font' | 'Layout' | 'Color' | 'Control' | 'TTS' | 'Language' | 'Integrations' | 'Custom'`
- `commandRegistry.ts:548` 还残留 `const aiPanelItems = [...]` 定义
- `commandRegistry.ts:714-719` 还有 `if (NODE_ENV !== 'production') { for (const def of aiPanelItems) items.push(createSettingsItem(def, 'AI')) }` block
- `commandRegistry.ts:156` icon map 仍有 `AI: PiRobot`
- `PiRobot` 是从 `react-icons/pi` import 的，删后变 unused
- `__tests__/services/command-registry-extended.test.ts:178-184` 测试"non-prod 下应该有 AI panel items" —— 整个 test case 应该删
- TS2589 在 `scopeToUser(supabase.from('literal-table-name').select(...), ctx)` 形态触发（PR2 trellis-implement 已知，当时在 `replicas.ts` / `upload.ts` 用 inline `.eq('user_id', ctx.userNo)` 绕开；但 `sync.ts:75` 和 `download.ts:91` 没绕，触发了 error）

## Decision (ADR-lite)

### ADR-1: AI 残留全部删除（不保留任何 AI panel 痕迹）

- **Context**: PR3 已经从用户视角彻底删了 AI，但内部 `commandRegistry` 还有 dev-only 的 AI panel items + icon map entry + test 引用
- **Decision**: 删干净——`aiPanelItems` 定义、icon map 中的 `AI: PiRobot`、`if NODE_ENV !== 'production'` 循环 block、`PiRobot` import、对应 test case 全部移除
- **Consequences**:
  - ✅ tsgo type error 1 / 4 / 5 消失
  - ✅ 跟 PR3 的"AI 全删"决策语义一致
  - ⚠️ 跟 readest 上游 fork 同步时 commandRegistry 冲突会大一些

### ADR-2: TS2589 触发处改为 inline `.eq('user_id', ctx.userNo)`

- **Context**: `scopeToUser(supabase.from('literal').select(...), ctx)` 在某些 chained query shape 下让 tsgo 进入 generic depth 爆炸。PR2 trellis-implement 报告已确认这是 PostgREST 类型链的固有问题，跟我们的 helper 无关
- **Decision**: 镜像 PR2 `replicas.ts` / `upload.ts` 的处理——把这两处 `scopeToUser(...)` 替换成 inline `.eq('user_id', ctx.userNo)`，加一行注释指向 CI grep 作为 user_id 隔离的 enforcement
- **Consequences**:
  - ✅ TS2589 消失
  - ⚠️ 应用层 `'user_id'` 字面量出现处 +2（grep 检查列表需要包含 sync.ts 和 download.ts）

## Requirements

- [ ] `commandRegistry.ts:156` icon map 移除 `AI: PiRobot,`
- [ ] `commandRegistry.ts:548` `const aiPanelItems = [...]` 整段定义移除
- [ ] `commandRegistry.ts:714-719` `if NODE_ENV !== 'production' { for (const def of aiPanelItems) ... }` block 移除
- [ ] `commandRegistry.ts` `PiRobot` import 移除（如果删后 unused）
- [ ] `__tests__/services/command-registry-extended.test.ts:178-184` "should include AI panel items in non-production" test case 移除
- [ ] `pages/api/sync.ts:75` `scopeToUser(...)` → inline `.eq('user_id', ctx.userNo)` + 注释
- [ ] `pages/api/storage/download.ts:91` `scopeToUser(...)` → inline `.eq('user_id', ctx.userNo)` + 注释

## Acceptance Criteria

- [ ] `cd apps/readest-app && pnpm lint` — 0 type error
- [ ] `cd apps/readest-app && pnpm test --run` — 4078 baseline 或 -1（删了 AI panel test 后是 4077），其他不退化
- [ ] `git push origin dev` pre-push hook 不再因 type error 卡（submodule pointer commit `c42397de` 能 push 上去）
- [ ] `grep -r "aiPanelItems\|'AI'\|PiRobot" src/services/commandRegistry.ts src/__tests__/services/command-registry-*.ts` 无结果

## Definition of Done

- 全量 `pnpm lint` + `pnpm test --run` 绿灯
- `git push origin dev` 成功（包括 `c42397de` submodule pointer）

## Out of Scope

- `scopeToUser` 本身的 type 优化（深层 PostgREST chained builder 类型问题，需要 supabaseAdmin 层重构，超出本任务范围）
- 把已有的 `scopeToUser` callsites（`sync/replica-keys.ts` 等）反向改成 inline——它们没有触发 TS2589，能用就不动
- package.json 移除 stripe / @stripe/_ / @assistant-ui/_ / jwt-decode（PR3 deferred 项）
- public/locales/\* 死掉的 i18n keys

## Technical Notes

### 关键文件

- `apps/readest-app/src/services/commandRegistry.ts` — 3 处删除
- `apps/readest-app/src/__tests__/services/command-registry-extended.test.ts` — 1 个 test case 删
- `apps/readest-app/src/pages/api/sync.ts` — 1 处 scopeToUser → inline
- `apps/readest-app/src/pages/api/storage/download.ts` — 1 处 scopeToUser → inline

### 类型定义参考

- `apps/readest-app/src/components/settings/SettingsDialog.tsx:36-44` `SettingsPanelType`（不可加 AI）
- `apps/readest-app/src/utils/supabaseAdmin.ts` `scopeToUser` / `UserContext`（不动）

### 风险

- 删 AI 残留时如果有其他 file 引用 `aiPanelItems` —— 需要先 grep 确认无其他引用
- `scopeToUser` → inline 后 grep CI 规则要把 `pages/api/sync.ts` 和 `pages/api/storage/download.ts` 加进 allowlist（避免被报 "未走 helper"）
