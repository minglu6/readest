/**
 * Unit tests for `<Drawer />` — the right-side slide-in panel atom used by
 * BookFormDrawer.
 *
 * What we verify:
 * - Renders nothing when `open=false`.
 * - When open: renders a dialog with the given title, body, and footer.
 * - The close button + backdrop click + ESC all call `onClose`.
 * - Body scroll lock is applied when open and removed when closed.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import Drawer from '../../components/Drawer';

afterEach(() => {
  cleanup();
  document.body.style.overflow = '';
});

describe('<Drawer />', () => {
  it('renders nothing when closed', () => {
    render(
      <Drawer open={false} title='标题' onClose={() => undefined}>
        body
      </Drawer>,
    );
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('renders the title + body + footer when open', () => {
    render(
      <Drawer
        open
        title='上传书目'
        onClose={() => undefined}
        footer={<button type='button'>提交</button>}
      >
        <div>BODY-CONTENT</div>
      </Drawer>,
    );
    expect(screen.getByRole('dialog', { name: '上传书目' })).toBeTruthy();
    expect(screen.getByText('BODY-CONTENT')).toBeTruthy();
    expect(screen.getByRole('button', { name: '提交' })).toBeTruthy();
  });

  it('calls onClose when the X button is clicked', () => {
    const onClose = vi.fn();
    render(
      <Drawer open title='t' onClose={onClose}>
        x
      </Drawer>,
    );
    fireEvent.click(screen.getByRole('button', { name: '关闭抽屉' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('calls onClose when the backdrop is clicked', () => {
    const onClose = vi.fn();
    render(
      <Drawer open title='t' onClose={onClose}>
        x
      </Drawer>,
    );
    fireEvent.click(screen.getByRole('button', { name: '关闭' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('calls onClose on ESC keypress', () => {
    const onClose = vi.fn();
    render(
      <Drawer open title='t' onClose={onClose}>
        x
      </Drawer>,
    );
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('locks body scroll when open and restores on close', () => {
    const { unmount } = render(
      <Drawer open title='t' onClose={() => undefined}>
        x
      </Drawer>,
    );
    expect(document.body.style.overflow).toBe('hidden');
    unmount();
    // After unmount the effect cleanup restores the prior value.
    expect(document.body.style.overflow).toBe('');
  });
});
