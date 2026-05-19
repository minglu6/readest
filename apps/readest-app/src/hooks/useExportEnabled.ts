import { isExportEnabled } from '@/helpers/export';

/**
 * React hook wrapper around {@link isExportEnabled}.
 *
 * Components should call this instead of the plain helper so that when
 * export gating becomes runtime-configurable (e.g. reading from
 * `useSettingsStore.settings.exportDisabled` or an admin-pushed flag),
 * the migration only touches this hook plus the helper — every call site
 * stays unchanged.
 */
export const useExportEnabled = (): boolean => isExportEnabled();
