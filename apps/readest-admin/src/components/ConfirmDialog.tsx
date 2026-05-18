'use client';
/**
 * `<ConfirmDialog />` — generic confirmation modal used for destructive
 * operations.
 *
 * SGTP §13.3 mandates a second confirmation for delete, and the copy MUST
 * include the target object name + an irreversibility warning. This atom
 * centralizes the chrome so every delete confirmation looks the same.
 *
 * Behavior:
 *
 * - ESC + backdrop click + Cancel all dismiss.
 * - `onConfirm` returns a promise; while pending, the confirm button shows
 *   a spinner-like label and is disabled. Errors are surfaced via the
 *   `error` prop the parent passes back in.
 * - Confirm button uses the SGTP filled-primary palette (PRD doesn't define
 *   a destructive-red button — the brand primary is fine because the
 *   warning text already communicates risk per §13.3).
 *
 * SGTP doesn't ship a Modal atom for P1-3, so we follow the fallback
 * principle (ai-generation.md §4): nearest-semantic surface, conservative
 * visuals — a centered card on the dimmed backdrop with the standard card
 * padding + drop-shadow used by `<Drawer />`.
 */
import { useEffect, type ReactNode } from 'react';
import Button from './Button';

export interface ConfirmDialogProps {
  open: boolean;
  title: ReactNode;
  /** Body copy — MUST include the target object name per SGTP §13.3. */
  message: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  /** When true, the confirm button is disabled and shows a busy label. */
  busy?: boolean;
  /** Inline error to render below the message (e.g. API failure). */
  error?: string | null;
  onConfirm: () => void;
  onCancel: () => void;
}

export default function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel = '确认',
  cancelLabel = '取消',
  busy = false,
  error = null,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy) onCancel();
    };
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    document.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      document.removeEventListener('keydown', onKey);
    };
  }, [open, busy, onCancel]);

  if (!open) return null;

  return (
    <div
      className='fixed inset-0 z-40 flex items-center justify-center'
      role='dialog'
      aria-modal='true'
    >
      <button
        type='button'
        aria-label='关闭'
        onClick={() => {
          if (!busy) onCancel();
        }}
        className='absolute inset-0 cursor-default bg-black/40'
      />
      <div
        className='border-border-light bg-surface p-card w-[420px] rounded-lg border shadow-[0px_5px_8px_0px_rgba(0,0,0,0.05),0px_8px_20px_0px_rgba(0,0,0,0.1)]'
        // `relative` so the card sits above the absolutely-positioned backdrop.
        style={{ position: 'relative' }}
      >
        <h2 className='text-heading-4 text-text-primary mb-2'>{title}</h2>
        <div className='text-body-sm text-text-primary'>{message}</div>
        {error ? (
          <p role='alert' className='text-caption text-error mt-2'>
            {error}
          </p>
        ) : null}
        <div className='mt-section flex justify-end gap-2'>
          <Button variant='secondary' onClick={onCancel} disabled={busy}>
            {cancelLabel}
          </Button>
          <Button variant='primary' onClick={onConfirm} disabled={busy}>
            {busy ? '处理中…' : confirmLabel}
          </Button>
        </div>
      </div>
    </div>
  );
}
