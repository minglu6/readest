# 修复 reader 同步阅读进度时的 XPointer → CFI 转换错误

## Goal

打开一本从云端拉回阅读进度的书时，`applyRemoteProgress` 调 `getCFIFromXPointer` 解析 KOReader 写的 XPointer 路径失败，控制台报 `Error: Failed to convert XPointer ... Element index 0 out of bounds for tag div`，Next.js dev overlay 计入 issue 计数。修目标：让 reader 在 KOReader/CRE-engine 写的 XPointer 跟 foliate-js DOM 结构不匹配时优雅降级，不再 spam error 日志，并尽量保留远程进度同步能力（用 `syncedConfig.location` 的 CFI 作 fallback）。

## What I already know

### 抛错点

`apps/readest-app/src/utils/xcfi.ts:295-304`，`resolveXPointerPath` 内部：

```ts
const children = Array.from(current.children).filter(
  (child) => !XCFI.isCfiInert(child) && child.tagName.toLowerCase() === tagName?.toLowerCase(),
);
if (index >= children.length) {
  throw new Error(`Element index ${index} out of bounds for tag ${tagName}`);
}
```

当 XPointer 段 `div[1]` 在当前 body 下找不到任何 `<div>` 直接 children，`children=[]`、`index=0`、`0 >= 0` 命中抛错。

### 调用链

1. `apps/readest-app/src/app/reader/hooks/useProgressSync.ts:137` — `applyRemoteProgress` 调 `getCFIFromXPointer(xpointer, doc, index, bookDoc)`
2. `xcfi.ts:559-577` — `getCFIFromXPointer` 通过 `XCFI.extractSpineIndex(xpointer)` 拿 spine index，再调 `converter.xPointerToCFI(xpointer)`
3. `xcfi.ts:53-63` — `xPointerToCFI` 走 `convertPointXPointerToCFI` → `parseXPointer` → `resolveXPointerPath`，命中 line 303 抛错
4. 错误向上冒泡到 `useProgressSync.ts:179-181` 的 `.catch(error => console.error('Failed to apply remote progress', error))` —— 已经 catch 了，但 `console.error` 让 Next.js dev overlay 计入 issue

### Root cause（非 regression）

- XPointer 是 KOReader cre-engine 的路径格式，源头是 readest.koplugin 把阅读进度同步上云
- readest-app 用 foliate-js parse epub，DOM 结构跟 cre-engine 不一致：cre-engine 把所有 chapter body 包了一层 `<div>`，foliate-js 没有
- 所以 XPointer `/body/DocFragment[N]/body/div[1]/...` 的第一段 `body/div[1]` 在 foliate-js DOM 上就 resolve 不到
- 这是 readest <-> KOReader 双向同步的固有兼容性边界，**跟最近 logout/clear cache 的改动无关**

### 当前 fallback 链路（已有但没生效）

`useProgressSync.ts:127-145` 已经有两层来源：

1. `remoteCFILocation = syncedConfig.location` —— foliate-js native CFI（line 129）
2. `xpointer` → `candidateCFI` —— KO 的 XPointer 转换出来的 CFI（line 137-142）
3. 比较两者，取更靠后的（line 143-145）

**但是**：XPointer 转换抛异常后，整个 `applyRemoteProgress` 被 catch 在最外层吞掉，`remoteCFILocation = syncedConfig.location` 这一步的赋值也跟着丢了（因为 await 抛了），导致**该 sync 本完全失效**，view.goTo 没跑，hint 不显示。

## Assumptions (temporary)

- 用户优先级：消除 dev overlay 报 issue + 保住 native CFI 进度同步可用；XPointer 完全解析得对不对是 nice-to-have（要从 KOReader 同步过来的精确位置才需要它，CFI 同步精度已经够日常用）。
- 不打算真去兼容 cre-engine 的 `<div>` 包裹层（要做 fuzzy DOM matching，引入新 bug 风险）。
- 日志降级：XPointer 转换失败属于"预期边界情况"，降为 console.warn / console.info；真未知错误（CFI 同步崩、view 拿不到）才 console.error。

## Open Questions

仅 Blocking / Preference：

- [x] **修复策略** → **方案 1：fail-open + CFI fallback**：在 `useProgressSync.ts` 的 `applyRemoteProgress` 内对 `getCFIFromXPointer` 调用单独 try/catch；XPointer 解析失败时跳过 candidateCFI 计算，让 `remoteCFILocation = syncedConfig.location` 接管；catch 日志降级。改动小、风险低、保住 CFI 同步。
- [x] **日志等级** → **console.warn**：`console.warn('[progress-sync] XPointer conversion failed, falling back to CFI', error)`。不进 dev overlay issue 计数，但保留开发期可见性，方便未来排查 KOReader 兼容性。`useProgressSync.ts:180` 顶层的 `.catch(error => console.error(...))` 也保留 error 级别（用于真未知异常如 view 拿不到、CFI.compare 抛错等）。
- [x] **单测覆盖** → **必需**（Definition of Done 默认要求）：单测 mock `getCFIFromXPointer` reject 一个 XPointer error，断言 applyRemoteProgress 仍调用 view.goTo(syncedConfig.location) + 不打 console.error；另加一个 happy path 测试断言 XPointer 成功时 candidateCFI 仍能被采用。

## Requirements

- 在 `applyRemoteProgress` 内对 `getCFIFromXPointer` 调用单独 try/catch（不靠 useEffect 外层 catch 兜底）。
- catch 块内：
  - `console.warn('[progress-sync] XPointer conversion failed, falling back to CFI', error)`
  - 不抛出，不重置 `remoteCFILocation`，让后续 `remoteCFILocation = syncedConfig.location` 流程正常走完
- 保留 `useProgressSync.ts:180` 顶层 `.catch(error => console.error(...))`，专门 cover 真未知异常路径。
- 不破坏已有 "两源比较取较后" 的同步语义（XPointer 成功时仍能跟 syncedConfig.location 取大）。
- 不动 `xcfi.ts` 的解析逻辑（不引入 fuzzy DOM 兼容）。

## Acceptance Criteria

- [ ] **AC-1 native CFI fallback**：syncedConfig 同时有 xpointer 和 location 且 xpointer 解析失败时，进度同步仍按 syncedConfig.location 走 view.goTo + 派发 hint。
- [ ] **AC-2 dev overlay 不再 count**：浏览器 Next.js dev overlay 在 XPointer 失败时不再把它计入 "1 Issue"。
- [ ] **AC-3 happy path 不变**：XPointer 解析成功时仍参与 candidateCFI 计算 + 与 syncedConfig.location 取较后。
- [ ] **AC-4 真未知错误浮出**：view 拿不到、CFI.compare 抛错等真未知异常仍用 `useProgressSync.ts:180` 顶层的 `console.error` 打出。
- [ ] **AC-5 单测覆盖**：
  - mock `getCFIFromXPointer` reject 一个 XPointer error，断言仍调 `view.goTo(syncedConfig.location)` + console.warn 调用了 + console.error 没被调用
  - mock `getCFIFromXPointer` 返回更靠后的 CFI，断言 view.goTo 用 candidateCFI（而非 syncedConfig.location）

## Definition of Done

- 单测覆盖上面 AC。
- 浏览器 / dev overlay 复测：登录后打开有 KOReader 进度的书，左下角不再有 "1 issue"。
- lint / typecheck / 测试套件全过。
- 不引入 backwards-compatibility 残留代码。

## Out of Scope

- 真修 cre-engine `<div>` 包裹层与 foliate-js DOM 的结构差（需要重写 resolveXPointerPath 容错逻辑，scope 大，回报不明显，后续 task）。
- KOReader 端 XPointer 写入格式调整（要改 .koplugin Lua 代码，跨仓库）。
- 改 sync 协议本身（去掉 xpointer 字段或加新字段）。
- 调整 console.error 收集到 dev overlay 的 Next.js 行为（这是 framework 行为，不该让 app 适配 framework）。

## Technical Approach

唯一改动文件：`apps/readest-app/src/app/reader/hooks/useProgressSync.ts`

将现有 line 133-145：

```ts
if (xpointer && view && bookData && bookData.bookDoc) {
  const pContents = view.renderer.getContents();
  const pIdx = view.renderer.primaryIndex;
  const content = pContents.find((x) => x.index === pIdx) ?? pContents[0];
  const candidateCFI = await getCFIFromXPointer(
    xpointer,
    content?.doc,
    content?.index,
    bookData.bookDoc,
  );
  if (!remoteCFILocation || CFI.compare(remoteCFILocation, candidateCFI) < 0) {
    remoteCFILocation = candidateCFI;
  }
}
```

改造为：

```ts
if (xpointer && view && bookData && bookData.bookDoc) {
  const pContents = view.renderer.getContents();
  const pIdx = view.renderer.primaryIndex;
  const content = pContents.find((x) => x.index === pIdx) ?? pContents[0];
  try {
    const candidateCFI = await getCFIFromXPointer(
      xpointer,
      content?.doc,
      content?.index,
      bookData.bookDoc,
    );
    if (!remoteCFILocation || CFI.compare(remoteCFILocation, candidateCFI) < 0) {
      remoteCFILocation = candidateCFI;
    }
  } catch (error) {
    // KOReader (cre-engine) writes XPointer assuming an extra <div> wrapper that
    // foliate-js DOM doesn't have, so resolveXPointerPath can throw "Element
    // index N out of bounds". The syncedConfig.location CFI (already assigned
    // to remoteCFILocation above) is the safe fallback — don't let this
    // tear down the whole sync flow.
    console.warn('[progress-sync] XPointer conversion failed, falling back to CFI', error);
  }
}
```

测试新增：`apps/readest-app/src/__tests__/app/reader/hooks/useProgressSync.test.ts`（若不存在则创建）—— 覆盖 AC-5 两条断言。

## Decision (ADR-lite)

**Context**: 跨阅读器（KOReader → readest）阅读进度同步时，KOReader 的 XPointer 路径在 foliate-js DOM 上 resolve 失败。错误已被外层 catch 吞掉，但用 `console.error` 打日志导致 Next.js dev overlay 误报 issue，同时整个 `applyRemoteProgress` 在 await 抛错后中断，**连可用的 native CFI 进度也丢了**。

**Decision**: fail-open，在 XPointer 转换处单独 try/catch，失败时 console.warn 不抛，让已经赋值的 `remoteCFILocation = syncedConfig.location`（native CFI）正常走完后续 view.goTo + hint 流程。

**Consequences**:

- ✅ 修掉 dev overlay 误报；同步功能在 XPointer 失败时不再全瘫
- ✅ 改动仅一个 hook 内 ~10 行 + 单测，无外溢
- ⚠️ KOReader 的 XPointer 精确位置在 fallback 时丢失（CFI 位置可能略不同），但 readest push 上去的 CFI 已经够日常用
- ⚠️ XPointer 解析 bug 本身未真修：未来真要 KOReader ↔ readest 双向精确同步，要在 `xcfi.ts:resolveXPointerPath` 加 cre-engine DOM 形态适配 —— 另起任务

## Technical Notes

- 关键文件：
  - `apps/readest-app/src/app/reader/hooks/useProgressSync.ts:117-184`（applyRemoteProgress + Pull effect）
  - `apps/readest-app/src/utils/xcfi.ts:53-63, 195-310, 559-577`（XCFI converter + helpers）
  - `apps/readest-app/src/utils/__tests__/xcfi*.test.ts`（如果存在）
- 同步源：`apps/readest.koplugin/` 写 XPointer 到云端；readest-app 读
- 错误现场触发条件：从 KOReader 同步过来的 book progress，且本地 epub 解析后 body 直接 children 无 `<div>`
