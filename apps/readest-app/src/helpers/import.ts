/**
 * Import gating primitive.
 *
 * iSungrow hybrid model (updated): the deployment now lets end users import
 * their OWN ebooks — from local files, directories, OPDS catalogs, the Tauri
 * "open-with" deep-link, or drag-drop — and push them to their personal cloud
 * for cross-device reading, WeRead-style. This flag enables the import entry
 * points (menus, drag-drop, open-with, "+" tile) and the upload/sync plumbing
 * (`appService.importBook`, push paths, transfer-manager `queueUpload`).
 *
 * It does NOT, on its own, re-clutter admin 书库 books: the per-book card/detail
 * cloud-transfer UI is gated on PROVENANCE (`book.isUserImported`), not this
 * flag. Admin books stay clean (auto-download on open, no transfer buttons, no
 * private badge); only the user's own imported books show the private lock
 * badge + upload affordance. See BookItem.tsx / BookDetailView.tsx.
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
 * Pairs with `useExportEnabled` / `isExportEnabled` — export stays disabled.
 */
export const isImportEnabled = (): boolean => true;
