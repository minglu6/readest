import clsx from 'clsx';
import * as React from 'react';
import { useTranslation } from '@/hooks/useTranslation';
import { useKeyDownActions } from '@/hooks/useKeyDownActions';
import ModalPortal from '@/components/ModalPortal';

interface AddToShelfAlertProps {
  bookTitle?: string;
  /** Add to shelf, then continue closing. */
  onAdd: () => void;
  /** Skip adding; continue closing. Also the Escape / Back default. */
  onSkip: () => void;
}

/**
 * WeRead-style "Add to Shelf?" confirmation shown when the user actively closes
 * a book back to the library and the book is not yet on their shelf.
 *
 * Both choices proceed with the close — "Not Now" simply skips the shelf write.
 * Escape / hardware Back map to "Not Now" so the dialog never traps the user.
 *
 * E-ink: uses `modal-box` (auto 1px border, no shadow) for the surface, a solid
 * `btn-primary` CTA (inverts on e-ink) paired with a borderless ghost cancel so
 * the two actions stay distinguishable without relying on hover/color.
 */
const AddToShelfAlert: React.FC<AddToShelfAlertProps> = ({ bookTitle, onAdd, onSkip }) => {
  const _ = useTranslation();
  const divRef = useKeyDownActions({ onCancel: onSkip, onConfirm: onAdd });

  return (
    <ModalPortal>
      <div
        ref={divRef}
        role='alertdialog'
        aria-modal='true'
        className={clsx(
          'modal-box flex flex-col gap-4 p-6',
          'w-full max-w-[90vw] sm:max-w-[24rem]',
        )}
      >
        <div className='flex flex-col gap-2'>
          <h3 className='text-base font-semibold'>{_('Add to Shelf?')}</h3>
          <p className='text-base-content/70 text-sm'>
            {bookTitle
              ? _('Add "{{title}}" to your shelf so you can find it later?', { title: bookTitle })
              : _('Add this book to your shelf so you can find it later?')}
          </p>
        </div>
        <div className='flex items-center justify-end gap-2'>
          <button className={clsx('btn btn-ghost btn-sm eink-bordered')} onClick={onSkip}>
            {_('Not Now')}
          </button>
          <button className={clsx('btn btn-primary btn-sm')} onClick={onAdd}>
            {_('Add to Shelf')}
          </button>
        </div>
      </div>
    </ModalPortal>
  );
};

export default AddToShelfAlert;
