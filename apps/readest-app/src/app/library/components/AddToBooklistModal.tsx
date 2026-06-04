import clsx from 'clsx';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { MdCheck, MdRemove } from 'react-icons/md';
import { LuBookmark, LuPlus } from 'react-icons/lu';

import { Book } from '@/types/book';
import { useEnv } from '@/context/EnvContext';
import { useTranslation } from '@/hooks/useTranslation';
import { useLibraryStore } from '@/store/libraryStore';
import { useResponsiveSize } from '@/hooks/useResponsiveSize';
import { useKeyDownActions } from '@/hooks/useKeyDownActions';
import { deriveTags } from '../utils/libraryUtils';

interface AddToBooklistModalProps {
  libraryBooks: Book[];
  /** Selected items from the shelf — book hashes and/or group ids. */
  selectedBooks: string[];
  onCancel: () => void;
  onConfirm: () => void;
}

/** Tri-state of a tag's checkbox across the current selection. */
type CheckState = 'all' | 'some' | 'none';

/**
 * Resolve the concrete (non-deleted) books behind the shelf selection. A
 * selection entry is either a book hash or a group id, so we expand both
 * (mirrors GroupingModal's `book.hash === id || book.groupId === id`).
 */
const resolveSelectedBooks = (libraryBooks: Book[], selectedBooks: string[]): Book[] => {
  const seen = new Set<string>();
  const books: Book[] = [];
  for (const id of selectedBooks) {
    for (const book of libraryBooks) {
      if (book.deletedAt) continue;
      if ((book.hash === id || book.groupId === id) && !seen.has(book.hash)) {
        seen.add(book.hash);
        books.push(book);
      }
    }
  }
  return books;
};

/**
 * Personal-booklist membership editor (weread-style "我的书单"). Personal
 * booklists are M:N tags on `book.tags`; this single modal both *adds* and
 * *removes* membership: each existing booklist shows a tri-state checkbox
 * reflecting whether all / some / none of the selected books carry that tag.
 * Toggling it on adds the tag to every selected book; toggling it off removes
 * it from all of them. A "new booklist" input creates a fresh tag (added to all
 * selected books on confirm).
 *
 * Persistence mirrors GroupingModal: mutate `book.tags` + bump `updatedAt`, then
 * `setLibrary` + `appService.saveLibraryBooks` (local always wins; the normal
 * book auto-sync pushes the change cross-device when sync is enabled).
 */
const AddToBooklistModal: React.FC<AddToBooklistModalProps> = ({
  libraryBooks,
  selectedBooks,
  onCancel,
  onConfirm,
}) => {
  const _ = useTranslation();
  const { appService } = useEnv();
  const { setLibrary } = useLibraryStore();

  const divRef = useKeyDownActions({ onCancel });
  const inputRef = useRef<HTMLInputElement>(null);
  const iconSize = useResponsiveSize(16);

  // The concrete books behind the selection (stable for this modal's lifetime).
  const targetBooks = useMemo(
    () => resolveSelectedBooks(libraryBooks, selectedBooks),
    [libraryBooks, selectedBooks],
  );

  // Existing personal booklists across the whole library.
  const existingTags = useMemo(() => deriveTags(libraryBooks), [libraryBooks]);

  // Initial tri-state per existing tag, computed from the selection.
  const initialStates = useMemo(() => {
    const states = new Map<string, CheckState>();
    for (const { name } of existingTags) {
      const withTag = targetBooks.filter((book) => (book.tags ?? []).includes(name)).length;
      const state: CheckState =
        withTag === 0 ? 'none' : withTag === targetBooks.length ? 'all' : 'some';
      states.set(name, state);
    }
    return states;
  }, [existingTags, targetBooks]);

  // The user's *desired* tri-state per tag. Seeded from the selection:
  //   'all'  → tag is on every selected book   (checked)
  //   'some' → tag is on only some of them      (indeterminate)
  //   'none' → tag is on none of them           (unchecked)
  // Only 'all' force-adds the tag to every selected book and only 'none'
  // force-removes it; 'some' means "leave each book's membership as it is".
  // Clicking resolves the ambiguity: an indeterminate ('some') tag jumps to
  // 'all' on first click, then toggles 'all' ⇄ 'none' thereafter.
  const [desired, setDesired] = useState<Map<string, CheckState>>(new Map());
  // Tags created in this session (rendered at the top, always 'all').
  const [newTags, setNewTags] = useState<string[]>([]);
  const [draftName, setDraftName] = useState('');

  useEffect(() => {
    setDesired(new Map(initialStates));
  }, [initialStates]);

  const stateOf = (name: string): CheckState => {
    if (newTags.includes(name)) return desired.get(name) ?? 'all';
    return desired.get(name) ?? initialStates.get(name) ?? 'none';
  };

  const toggleTag = (name: string) => {
    setDesired((prev) => {
      const next = new Map(prev);
      const current = next.get(name) ?? initialStates.get(name) ?? 'none';
      // 'some' and 'none' both move to 'all' (opt-in); 'all' moves to 'none'.
      next.set(name, current === 'all' ? 'none' : 'all');
      return next;
    });
  };

  const handleAddNewTag = () => {
    const name = draftName.trim();
    if (!name) return;
    if (!newTags.includes(name) && !existingTags.some((tag) => tag.name === name)) {
      setNewTags((prev) => [name, ...prev]);
    }
    setDesired((prev) => new Map(prev).set(name, 'all'));
    setDraftName('');
  };

  const handleConfirm = () => {
    // Commit any draft the user typed but didn't explicitly add.
    const pendingDraft = draftName.trim();
    const resolved = new Map(desired);
    if (pendingDraft && !resolved.has(pendingDraft)) resolved.set(pendingDraft, 'all');

    let changed = false;
    for (const book of targetBooks) {
      const current = book.tags ?? [];
      const tagSet = new Set(current);
      // Apply only the tags the user resolved to 'all' (add) or 'none' (remove);
      // 'some' (and any tag the modal doesn't manage) is left untouched.
      resolved.forEach((state, name) => {
        if (state === 'all') tagSet.add(name);
        else if (state === 'none') tagSet.delete(name);
      });
      const nextTags = Array.from(tagSet);
      const isSame =
        nextTags.length === current.length && nextTags.every((tag) => current.includes(tag));
      if (!isSame) {
        book.tags = nextTags;
        book.updatedAt = Date.now();
        changed = true;
      }
    }

    if (changed) {
      setLibrary([...libraryBooks]);
      appService?.saveLibraryBooks(libraryBooks);
    }
    onConfirm();
  };

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  // Session-new tags on top, then existing booklists.
  const rows = useMemo(
    () => [...newTags, ...existingTags.map(({ name }) => name)],
    [newTags, existingTags],
  );

  return (
    <div className='fixed inset-0 flex items-center justify-center'>
      <div
        ref={divRef}
        className={clsx(
          'modal-box bg-base-100 overflow-y-auto rounded-2xl shadow-xl',
          'max-h-[85%] w-[95%] min-w-64 max-w-[440px] p-6 sm:w-[70%]',
        )}
      >
        <h2 className='text-center text-lg font-bold'>{_('Add to Booklist')}</h2>

        {/* New booklist input */}
        <div className='mt-4 flex items-center gap-2'>
          <input
            type='text'
            ref={inputRef}
            value={draftName}
            placeholder={_('New Booklist')}
            onChange={(e) => setDraftName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleAddNewTag();
              if (e.key === 'Escape') setDraftName('');
              e.stopPropagation();
            }}
            className={clsx(
              'eink-bordered input input-ghost w-full border-0 px-2',
              'text-base !outline-none sm:text-sm',
            )}
          />
          <button
            type='button'
            onClick={handleAddNewTag}
            aria-label={_('New Booklist')}
            className={clsx(
              'btn btn-ghost flex h-9 min-h-9 w-9 items-center justify-center p-0',
              draftName.trim() ? 'text-primary' : 'btn-disabled opacity-50',
            )}
          >
            <LuPlus size={iconSize} />
          </button>
        </div>

        {/* Booklist membership list */}
        {rows.length > 0 ? (
          <ul className='booklists-list mt-4 flex flex-col gap-1 overflow-x-hidden'>
            {rows.map((name) => {
              const state = stateOf(name);
              return (
                <li key={name}>
                  <button
                    type='button'
                    onClick={() => toggleTag(name)}
                    aria-pressed={state === 'all'}
                    className={clsx(
                      'hover:bg-base-300 text-base-content flex w-full items-center gap-3',
                      'rounded-md px-2 py-2 text-start',
                    )}
                  >
                    <span
                      className={clsx(
                        'eink-bordered flex h-5 w-5 shrink-0 items-center justify-center rounded',
                        'border',
                        state === 'all'
                          ? 'bg-primary border-primary text-base-100'
                          : state === 'some'
                            ? 'border-primary text-primary'
                            : 'border-base-content/30 text-transparent',
                      )}
                    >
                      {state === 'all' && <MdCheck size={iconSize - 2} />}
                      {state === 'some' && <MdRemove size={iconSize - 2} />}
                    </span>
                    <LuBookmark size={iconSize} className='text-base-content/60 shrink-0' />
                    <span className='min-w-0 flex-1 truncate text-base sm:text-sm'>{name}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className='text-base-content/60 mt-6 text-center text-sm'>
            {_('No booklists yet. Create one above.')}
          </p>
        )}

        {/* Footer actions */}
        <div className='mt-6 flex justify-end gap-x-8 p-2'>
          <button type='button' onClick={onCancel} className='flex items-center'>
            {_('Cancel')}
          </button>
          <button type='button' onClick={handleConfirm} className='text-primary flex items-center'>
            {_('Confirm')}
          </button>
        </div>
      </div>
    </div>
  );
};

export default AddToBooklistModal;
