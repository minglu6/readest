import clsx from 'clsx';
import React from 'react';
import {
  MdOutlineCloudDownload,
  MdOutlineCloudUpload,
  MdOutlineDelete,
  MdOutlineEdit,
  MdSaveAlt,
  MdExpandMore,
  MdExpandLess,
} from 'react-icons/md';
import { PiStarFill } from 'react-icons/pi';
import { LuBookmark, LuLibrary } from 'react-icons/lu';

import { Book } from '@/types/book';
import { BookMetadata } from '@/libs/document';
import { useExportEnabled } from '@/hooks/useExportEnabled';
import { useImportEnabled } from '@/hooks/useImportEnabled';
import { useTranslation } from '@/hooks/useTranslation';
import { useSettingsStore } from '@/store/settingsStore';
import { useEnv } from '@/context/EnvContext';
import {
  formatAuthors,
  formatDate,
  formatBytes,
  formatLanguage,
  formatPublisher,
  formatTitle,
} from '@/utils/book';
import { getProgressPercentage } from '@/app/library/utils/libraryUtils';
import { saveSysSettings } from '@/helpers/settings';
import BookCover from '@/components/BookCover';
import Dropdown from '../Dropdown';
import MenuItem from '../MenuItem';

interface BookDetailViewProps {
  book: Book;
  metadata: BookMetadata | null;
  fileSize: number | null;
  onEdit?: () => void;
  onDelete?: () => void;
  onDeleteCloudBackup?: () => void;
  onDeleteLocalCopy?: () => void;
  onDownload?: () => void;
  onUpload?: () => void;
  onExport?: () => void;
}

const BookDetailView: React.FC<BookDetailViewProps> = ({
  book,
  metadata,
  fileSize,
  onEdit,
  onDelete,
  onDeleteCloudBackup,
  onDeleteLocalCopy,
  onDownload,
  onUpload,
  onExport,
}) => {
  const _ = useTranslation();
  const { envConfig } = useEnv();
  const { settings } = useSettingsStore();
  const exportEnabled = useExportEnabled();
  const importEnabled = useImportEnabled();

  // --- Reading-decision panel (weread-style) ---------------------------------
  // A lightweight, read-only summary of "my state + where this book belongs",
  // surfaced above the metadata accordions so the user can judge the book at a
  // glance. Everything here is derived from fields already on the library `Book`
  // (no extra fetch, no book-content load) — see types/book.ts.
  const progressPercentage = getProgressPercentage(book);
  const readingStatus = book.readingStatus;
  const readingStatusLabel =
    readingStatus === 'finished'
      ? _('Finished')
      : readingStatus === 'reading'
        ? _('Reading')
        : readingStatus === 'unread'
          ? _('Unread')
          : null;
  const onShelf = book.addedToShelfAt != null;
  const lastUpdatedLabel = formatDate(book.updatedAt);

  // "Belongs to" chips: admin collections (starred when featured) + personal
  // booklists (`tags`). De-duplicated by name with collections winning so a name
  // shared by both never renders twice. The whole section is hidden when empty.
  const belongsToChips: { name: string; isFeatured: boolean; isTag: boolean }[] = [];
  const seenChipNames = new Set<string>();
  for (const collection of book.collections ?? []) {
    const name = collection.name?.trim();
    if (!name || seenChipNames.has(name)) continue;
    seenChipNames.add(name);
    belongsToChips.push({ name, isFeatured: collection.isFeatured, isTag: false });
  }
  for (const tag of book.tags ?? []) {
    const name = tag?.trim();
    if (!name || seenChipNames.has(name)) continue;
    seenChipNames.add(name);
    belongsToChips.push({ name, isFeatured: false, isTag: true });
  }

  const toggleSeriesCollapse = () => {
    saveSysSettings(envConfig, 'metadataSeriesCollapsed', !settings.metadataSeriesCollapsed);
  };

  const toggleOthersCollapse = () => {
    saveSysSettings(envConfig, 'metadataOthersCollapsed', !settings.metadataOthersCollapsed);
  };

  const toggleDescriptionCollapse = () => {
    saveSysSettings(
      envConfig,
      'metadataDescriptionCollapsed',
      !settings.metadataDescriptionCollapsed,
    );
  };

  return (
    <div className='relative w-full rounded-lg'>
      <div className='mb-6 me-4 flex h-32 items-start'>
        <div className='me-6 aspect-[28/41] h-32 shadow-lg sm:me-10'>
          <BookCover mode='list' book={book} />
        </div>
        <div className='title-author flex h-32 flex-col justify-between'>
          <div>
            <p className='text-base-content mb-2 line-clamp-2 break-words text-lg font-bold'>
              {formatTitle(book.title).replace(/\u00A0/g, ' ') || _('Untitled')}
            </p>
            <p className='text-neutral-content line-clamp-1'>
              {formatAuthors(book.author, book.primaryLanguage) || _('Unknown')}
            </p>
          </div>
          <div className='flex flex-nowrap items-center gap-3 sm:gap-x-4'>
            {onEdit && (
              <button
                onClick={onEdit}
                className={!metadata ? 'btn-disabled opacity-50' : ''}
                title={_('Edit Metadata')}
              >
                <MdOutlineEdit className='hover:fill-blue-500' />
              </button>
            )}
            {onDelete && (
              <Dropdown
                label={_('Delete Book Options')}
                className='dropdown-bottom dropdown-center flex justify-center'
                buttonClassName='btn btn-ghost h-8 min-h-8 w-8 p-0'
                toggleButton={<MdOutlineDelete className='fill-red-500' />}
              >
                <div
                  className={clsx(
                    'delete-menu dropdown-content no-triangle !relative',
                    'border-base-300 !bg-base-200 z-20 mt-1 max-w-[90vw] shadow-2xl',
                  )}
                >
                  <MenuItem
                    noIcon
                    transient
                    label={_('Remove from Cloud & Device')}
                    onClick={onDelete}
                  />
                  <MenuItem
                    noIcon
                    transient
                    label={_('Remove from Cloud Only')}
                    onClick={onDeleteCloudBackup}
                    disabled={!book.uploadedAt}
                  />
                  <MenuItem
                    noIcon
                    transient
                    label={_('Remove from Device Only')}
                    onClick={onDeleteLocalCopy}
                    disabled={!book.downloadedAt}
                  />
                </div>
              </Dropdown>
            )}
            {/* Both cloud transfer buttons are import-only. In the iSungrow
                readonly deployment (`importEnabled === false`) opening a book
                auto-downloads it on demand, so the manual "Download/Re-download
                from Cloud" entry is redundant — and "Upload to Cloud" never
                applies since users don't push their own books. Both stay out of
                the DOM in readonly mode, leaving Edit / Delete (+ Export under
                its own `exportEnabled` gate). Mirrors BookItem.tsx's gating. */}
            {book.uploadedAt && onDownload && importEnabled && (
              <button onClick={onDownload} title={_('Download from Cloud')}>
                <MdOutlineCloudDownload className='fill-base-content' />
              </button>
            )}
            {book.downloadedAt && onUpload && importEnabled && (
              <button
                onClick={onUpload}
                aria-label={_('Upload to Cloud')}
                title={_('Upload to Cloud')}
              >
                <MdOutlineCloudUpload className='fill-base-content' />
              </button>
            )}
            {book.downloadedAt && onExport && exportEnabled && (
              <button onClick={onExport} title={_('Export Book')}>
                <MdSaveAlt className='fill-base-content' />
              </button>
            )}
          </div>
        </div>
      </div>

      <div className='reading-decision flex flex-col gap-3'>
        {/* Reading-state row: progress + status badge + shelf marker + the last
            update time. Purely derived from the library Book — no fetch. */}
        <div className='reading-state flex flex-wrap items-center gap-x-3 gap-y-2'>
          <div className='flex items-center gap-1.5'>
            <span className='text-base-content text-sm font-semibold tabular-nums'>
              {progressPercentage === null ? _('Not started') : `${progressPercentage}%`}
            </span>
            {progressPercentage !== null && (
              <span
                className='bg-base-content/15 eink-bordered relative h-1 w-16 overflow-hidden rounded-full'
                role='progressbar'
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={progressPercentage}
                aria-label={`${progressPercentage}%`}
              >
                <span
                  aria-hidden
                  className='bg-primary eink:bg-base-content absolute inset-y-0 start-0 rounded-full'
                  style={{ width: `${progressPercentage}%` }}
                />
              </span>
            )}
          </div>
          {readingStatusLabel && (
            <span
              className={clsx(
                'eink-bordered inline-flex items-center rounded-full border px-2 py-0.5',
                'text-xs font-medium',
                readingStatus === 'finished'
                  ? 'border-emerald-300/50 bg-emerald-100 text-emerald-700 dark:border-emerald-700/50 dark:bg-emerald-900/90 dark:text-emerald-300'
                  : readingStatus === 'reading'
                    ? 'border-base-300 bg-base-200 text-base-content/80'
                    : 'border-amber-300/50 bg-amber-100 text-amber-700 dark:border-amber-700/50 dark:bg-amber-900/80 dark:text-amber-300',
              )}
              role='status'
            >
              {readingStatusLabel}
            </span>
          )}
          {onShelf && (
            <span
              className={clsx(
                'eink-bordered text-base-content/70 inline-flex items-center gap-1 rounded-full border px-2 py-0.5',
                'border-base-300 bg-base-200 text-xs font-medium',
              )}
            >
              <LuLibrary aria-hidden className='h-3 w-3 shrink-0' />
              {_('On Shelf')}
            </span>
          )}
          {lastUpdatedLabel && (
            <span className='text-neutral-content/70 text-xs'>
              {_('Last updated')}: {lastUpdatedLabel}
            </span>
          )}
        </div>

        {/* "Belongs to" chips: admin collections + personal booklists. The whole
            block is omitted when the book has neither. */}
        {belongsToChips.length > 0 && (
          <div className='belongs-to flex flex-wrap items-center gap-2'>
            <span className='text-neutral-content/70 text-xs font-medium'>{_('Belongs to')}</span>
            {belongsToChips.map((chip) => (
              <span
                key={`${chip.isTag ? 'tag' : 'collection'}:${chip.name}`}
                className={clsx(
                  'eink-bordered inline-flex items-center gap-1 rounded-full border px-2 py-0.5',
                  'border-base-200/80 bg-base-100/85 text-base-content text-xs font-medium',
                )}
              >
                {chip.isFeatured && (
                  <PiStarFill
                    aria-label={_('Featured')}
                    className='text-primary eink:text-base-content h-3 w-3 shrink-0'
                  />
                )}
                {chip.isTag && (
                  <LuBookmark aria-hidden className='text-base-content/55 h-3 w-3 shrink-0' />
                )}
                <span className='line-clamp-1'>{chip.name}</span>
              </span>
            ))}
          </div>
        )}
      </div>

      <div className='text-base-content my-4'>
        <div className='metadata-others'>
          <button
            className={clsx(
              'flex w-full items-center justify-between px-4 py-3 text-left transition-colors',
              settings.metadataOthersCollapsed ? 'hover:bg-base-200 rounded-lg' : '',
            )}
            onClick={toggleOthersCollapse}
          >
            <span className='text-neutral-content/85 text-base font-semibold'>{_('Metadata')}</span>
            <div className='transition-transform duration-200'>
              {settings.metadataOthersCollapsed ? (
                <MdExpandMore className='h-5 w-5' />
              ) : (
                <MdExpandLess className='h-5 w-5' />
              )}
            </div>
          </button>
          {!settings.metadataOthersCollapsed && (
            <div className='px-4 py-1'>
              <div className='grid grid-cols-2 gap-4 sm:grid-cols-3'>
                <div className='overflow-hidden'>
                  <span className='font-bold'>{_('Publisher')}</span>
                  <p className='text-neutral-content text-sm'>
                    {formatPublisher(metadata?.publisher || '') || _('Unknown')}
                  </p>
                </div>
                <div className='overflow-hidden pe-1 text-end sm:text-start'>
                  <span className='font-bold'>{_('Published')}</span>
                  <p className='text-neutral-content text-sm'>
                    {formatDate(metadata?.published, true) || _('Unknown')}
                  </p>
                </div>
                <div className='overflow-hidden'>
                  <span className='font-bold'>{_('Updated')}</span>
                  <p className='text-neutral-content text-sm'>{formatDate(book.updatedAt) || ''}</p>
                </div>
                <div className='overflow-hidden pe-1 text-end sm:text-start'>
                  <span className='font-bold'>{_('Added')}</span>
                  <p className='text-neutral-content text-sm'>{formatDate(book.createdAt) || ''}</p>
                </div>
                <div className='overflow-hidden'>
                  <span className='font-bold'>{_('Language')}</span>
                  <p className='text-neutral-content text-sm'>
                    {formatLanguage(metadata?.language) || _('Unknown')}
                  </p>
                </div>
                <div className='overflow-hidden pe-1 text-end sm:text-start'>
                  <span className='font-bold'>{_('Subjects')}</span>
                  <p className='text-neutral-content line-clamp-3 text-sm'>
                    {formatAuthors(metadata?.subject || '') || _('Unknown')}
                  </p>
                </div>
                <div className='overflow-hidden'>
                  <span className='font-bold'>{_('Format')}</span>
                  <p className='text-neutral-content text-sm'>{book.format || _('Unknown')}</p>
                </div>
                <div className='overflow-hidden pe-1 text-end sm:text-start'>
                  <span className='font-bold'>{_('File Size')}</span>
                  <p className='text-neutral-content text-sm'>
                    {formatBytes(fileSize) || _('Unknown')}
                  </p>
                </div>
                <div className='col-span-2 overflow-hidden sm:col-span-1'>
                  <span className='font-bold'>{_('Identifier')}</span>
                  <p className='text-neutral-content line-clamp-1 text-sm'>
                    {metadata?.identifier || _('Unknown')}
                  </p>
                </div>
              </div>
            </div>
          )}
        </div>
        <div className='metadata-series'>
          <button
            className={clsx(
              'flex w-full items-center justify-between px-4 py-3 text-left transition-colors',
              settings.metadataSeriesCollapsed ? 'hover:bg-base-200 rounded-lg' : '',
            )}
            onClick={toggleSeriesCollapse}
          >
            <span className='text-neutral-content/85 text-base font-semibold'>{_('Series')}</span>
            <div className='transition-transform duration-200'>
              {settings.metadataSeriesCollapsed ? (
                <MdExpandMore className='h-5 w-5' />
              ) : (
                <MdExpandLess className='h-5 w-5' />
              )}
            </div>
          </button>
          {!settings.metadataSeriesCollapsed && (
            <div className='px-4 py-1'>
              <div className='grid grid-cols-2 gap-4 sm:grid-cols-3'>
                <div className='overflow-hidden sm:col-span-2'>
                  <span className='font-bold'>{_('Series')}</span>
                  <p className='text-neutral-content text-sm'>{metadata?.series || _('Unknown')}</p>
                </div>
                <div className='overflow-hidden pe-1 text-end'>
                  <span className='font-bold'>{_('Series Index')}</span>
                  <p className='text-neutral-content text-sm'>
                    {metadata?.seriesIndex || _('Unknown')}
                  </p>
                </div>
              </div>
            </div>
          )}
        </div>
        <div className='metadata-description'>
          <button
            className={clsx(
              'flex w-full items-center justify-between rounded-lg px-4 py-3 text-left transition-colors',
              settings.metadataDescriptionCollapsed ? 'hover:bg-base-200' : '',
            )}
            onClick={toggleDescriptionCollapse}
          >
            <span className='text-neutral-content/85 text-base font-semibold'>
              {_('Description')}
            </span>
            <div className='transition-transform duration-200'>
              {settings.metadataDescriptionCollapsed ? (
                <MdExpandMore className='h-5 w-5' />
              ) : (
                <MdExpandLess className='h-5 w-5' />
              )}
            </div>
          </button>
          {!settings.metadataDescriptionCollapsed && (
            <div className='px-4 py-1'>
              <p
                className='text-neutral-content prose prose-sm max-w-full whitespace-pre-line text-sm'
                dangerouslySetInnerHTML={{
                  __html: metadata?.description || _('No description available'),
                }}
              ></p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default BookDetailView;
