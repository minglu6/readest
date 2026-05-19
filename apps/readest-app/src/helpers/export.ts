/**
 * Export gating primitive.
 *
 * In the iSungrow private deployment the readest-app must never allow the
 * end user to export book files or annotations — books are corporate
 * assets, the watermark feature is responsible for traceability, and an
 * export entry point would defeat both.
 *
 * MVP: hardcoded `false`. Every export UI entry and the matching
 * service-layer call are gated on this.
 *
 * Future migration target: read `useSettingsStore.settings.exportDisabled`
 * once an admin-config plumbing path exists. When that lands, only this
 * file (and `useExportEnabled`) need to change.
 *
 * Non-hook callable so service-layer code (which is not inside the React
 * tree) can use the same source of truth as the components. React
 * components should prefer `useExportEnabled()` so the call site is
 * stable, ESLint-friendly, and reactive when this becomes runtime config.
 */
export const isExportEnabled = (): boolean => false;
