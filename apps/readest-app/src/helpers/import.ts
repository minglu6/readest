/**
 * Import gating primitive.
 *
 * In the iSungrow private deployment the readest-app must never allow the
 * end user to import books from local files, directories, OPDS catalogs,
 * the Tauri "open-with" deep-link, or drag-drop. Books are corporate
 * assets centrally uploaded by admin; user-side import would defeat the
 * "readonly + selective download" model.
 *
 * MVP: hardcoded `false`. Every import UI entry (8+ vectors per PRD) and
 * the matching service-layer call (`appService.importBook`, push paths,
 * transfer-manager `queueUpload`) are gated on this.
 *
 * Future migration target: read `useSettingsStore.settings.importDisabled`
 * once an admin-config plumbing path exists. When that lands, only this
 * file (and `useImportEnabled`) need to change.
 *
 * Non-hook callable so service-layer code (which is not inside the React
 * tree) can use the same source of truth as the components. React
 * components should prefer `useImportEnabled()` so the call site is
 * stable, ESLint-friendly, and reactive when this becomes runtime config.
 *
 * Pairs with `useExportEnabled` / `isExportEnabled` — see
 * `.trellis/spec/readest-app/frontend/hook-guidelines.md` →
 * "Cross-boundary feature gate" pattern.
 */
export const isImportEnabled = (): boolean => false;
