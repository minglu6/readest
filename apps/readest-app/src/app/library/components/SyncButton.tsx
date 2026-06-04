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
 * Sync button surfacing the "Synced X ago" / "Never synced" status and a
 * one-tap pull. Phase ③ moved it out of the global titlebar into the
 * shelf-view header (`ShelfHeader`) — the user wants sync grouped with the
 * shelf (weread-style), so it no longer appears in the bookstore titlebar.
 *
 * It reads the same state it always did — `isSyncing` from the library store
 * and `lastSyncedAtBooks` from the settings store — so relocating it changes
 * only where it renders, not the sync source of truth.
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
