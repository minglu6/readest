'use client';

import clsx from 'clsx';
import React from 'react';
import dayjs from 'dayjs';
import { MdSync } from 'react-icons/md';

import { useLibraryStore } from '@/store/libraryStore';
import { useSettingsStore } from '@/store/settingsStore';
import { useTranslation } from '@/hooks/useTranslation';

interface SyncButtonProps {
  onPullLibrary: (fullRefresh?: boolean, verbose?: boolean) => void;
}

/**
 * Toolbar sync button shown in `LibraryHeader` in place of the (now
 * hidden) "Import Books" trigger when import is disabled. Surfaces the
 * "Synced X ago" / "Never synced" tooltip that used to live three levels
 * deep inside the Settings menu, so the user has direct access to the
 * one sync action available in the readonly deployment.
 *
 * Reuses existing i18n keys from `SettingsMenu` (`Synced {{time}}`,
 * `Never synced`) and the existing `animate-reverse-spin` class so we
 * don't add new translation surface.
 */
export const SyncButton: React.FC<SyncButtonProps> = ({ onPullLibrary }) => {
  const _ = useTranslation();
  // Narrow selectors so re-renders only happen when the values we
  // actually display change. See `state-management.md` —
  // "Selectors are inline at call sites... Pull only what you need".
  const isSyncing = useLibraryStore((s) => s.isSyncing);
  const lastSyncedAt = useSettingsStore((s) => s.settings.lastSyncedAtBooks);
  const label = lastSyncedAt
    ? _('Synced {{time}}', { time: dayjs(lastSyncedAt).fromNow() })
    : _('Never synced');

  return (
    <button
      type='button'
      title={label}
      aria-label={label}
      onClick={() => onPullLibrary(true, true)}
      disabled={isSyncing}
      className={clsx(
        'exclude-title-bar-mousedown',
        'touch-target flex h-6 min-h-6 items-center justify-center gap-1.5 px-2',
        '!bg-transparent',
        'cursor-pointer text-sm',
      )}
    >
      <MdSync
        role='none'
        className={clsx('m-0.5 h-5 w-5', isSyncing ? 'animate-reverse-spin' : '')}
      />
      <span className='hidden whitespace-nowrap sm:inline'>{label}</span>
    </button>
  );
};

export default SyncButton;
