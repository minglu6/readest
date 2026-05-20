import { isImportEnabled } from '@/helpers/import';

/**
 * React hook wrapper around {@link isImportEnabled}.
 *
 * Components should call this instead of the plain helper so that when
 * import gating becomes runtime-configurable (e.g. reading from
 * `useSettingsStore.settings.importDisabled` or an admin-pushed flag),
 * the migration only touches this hook plus the helper — every call site
 * stays unchanged.
 */
export const useImportEnabled = (): boolean => isImportEnabled();
