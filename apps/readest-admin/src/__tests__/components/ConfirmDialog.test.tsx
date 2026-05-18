/**
 * Unit tests for `<ConfirmDialog />` — the SGTP §13.3-mandated delete
 * confirmation modal.
 *
 * What we verify:
 * - Hidden when `open=false`.
 * - Title + message + custom labels render correctly.
 * - Confirm + cancel invoke their callbacks.
 * - Busy state disables both buttons and changes the confirm label.
 * - Error prop renders an alert below the message.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import ConfirmDialog from '../../components/ConfirmDialog';

afterEach(() => {
  cleanup();
  document.body.style.overflow = '';
});

describe('<ConfirmDialog />', () => {
  it('renders nothing when closed', () => {
    render(
      <ConfirmDialog
        open={false}
        title='删除'
        message='message'
        onConfirm={() => undefined}
        onCancel={() => undefined}
      />,
    );
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('renders the title and message when open', () => {
    render(
      <ConfirmDialog
        open
        title='删除书目'
        message='将永久删除《hello》'
        onConfirm={() => undefined}
        onCancel={() => undefined}
      />,
    );
    expect(screen.getByText('删除书目')).toBeTruthy();
    expect(screen.getByText('将永久删除《hello》')).toBeTruthy();
  });

  it('calls onConfirm when the confirm button is clicked', () => {
    const onConfirm = vi.fn();
    render(
      <ConfirmDialog
        open
        title='t'
        message='m'
        confirmLabel='确认删除'
        onConfirm={onConfirm}
        onCancel={() => undefined}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: '确认删除' }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it('calls onCancel when cancel is clicked or ESC is pressed', () => {
    const onCancel = vi.fn();
    render(
      <ConfirmDialog open title='t' message='m' onConfirm={() => undefined} onCancel={onCancel} />,
    );
    fireEvent.click(screen.getByRole('button', { name: '取消' }));
    expect(onCancel).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onCancel).toHaveBeenCalledTimes(2);
  });

  it('disables confirm and shows a busy label when busy=true', () => {
    render(
      <ConfirmDialog
        open
        busy
        title='t'
        message='m'
        confirmLabel='确认删除'
        onConfirm={() => undefined}
        onCancel={() => undefined}
      />,
    );
    const confirmBtn = screen.getByRole('button', { name: '处理中…' }) as HTMLButtonElement;
    expect(confirmBtn.disabled).toBe(true);
    const cancelBtn = screen.getByRole('button', { name: '取消' }) as HTMLButtonElement;
    expect(cancelBtn.disabled).toBe(true);
  });

  it('shows the error prop as an alert', () => {
    render(
      <ConfirmDialog
        open
        title='t'
        message='m'
        error='Network down'
        onConfirm={() => undefined}
        onCancel={() => undefined}
      />,
    );
    const alert = screen.getByRole('alert');
    expect(alert.textContent).toContain('Network down');
  });
});
