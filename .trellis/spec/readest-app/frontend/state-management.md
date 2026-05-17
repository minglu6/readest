# State Management

> How state is managed in this project.

---

## Overview

<!--
Document your project's state management conventions here.

Questions to answer:
- What state management solution do you use?
- How is local vs global state decided?
- How do you handle server state?
- What are the patterns for derived state?
-->

(To be filled by the team)

---

## State Categories

<!-- Local state, global state, server state, URL state -->

(To be filled by the team)

---

## When to Use Global State

<!-- Criteria for promoting state to global -->

(To be filled by the team)

---

## Server State

<!-- How server data is cached and synchronized -->

(To be filled by the team)

---

## Common Mistakes

### Mistake: Duplicate Defaults for the Same Persisted Key

**Symptom**: On a fresh install (or after `localStorage.clear()`), two parts of the UI render inconsistent state derived from the same persisted key — e.g. app chrome shows theme A while embedded content (iframes, popups, late-mounted panels) shows theme B.

**Cause**: The same `localStorage` key is read in two or more places, each with its own inline fallback:

```ts
// module A
const themeColor = localStorage.getItem('themeColor') || 'default';

// module B (different file)
const themeColor = localStorage.getItem('themeColor') || 'default';
```

When one fallback is updated (e.g. `'default'` → `'sungrow'`) and the other is missed, the two layers drift. The bug is silent until the persisted value is empty.

**Fix**: Treat persisted-key defaults as **single source of truth**. Extract one exported helper and have every reader call it:

```ts
// store/themeStore.ts
export const getInitialThemeColor = (): string => {
  if (typeof window !== 'undefined' && localStorage) {
    const defaultColor = window.__READEST_IS_EINK ? 'contrast' : 'sungrow';
    return localStorage.getItem('themeColor') || defaultColor;
  }
  return 'sungrow';
};

// utils/style.ts and any other reader
import { getInitialThemeColor } from '@/store/themeStore';
const themeColor = getInitialThemeColor();
```

If extracting a helper is too invasive in one change, at minimum mirror the fallback **exactly** (including device-mode / platform branches) and add a code comment in both places naming the contract — e.g. _"must match `themeStore.getInitialThemeColor()`"_.

**Prevention**: Before changing or adding any `localStorage.getItem('<KEY>') || <DEFAULT>` expression, `grep -rn "localStorage.getItem('<KEY>')" src/` to confirm every reader's default matches. See also `.trellis/spec/guides/cross-layer-thinking-guide.md` → "Persistence Key Default-Value Consistency".

**Real case**: `themeColor` default drift between `themeStore.getInitialThemeColor()` and `utils/style.ts`'s `getThemeCode()` caused first-launch app chrome (orange) to mismatch book-iframe styles (blue) when the SUNGROW theme was set as the new default.
