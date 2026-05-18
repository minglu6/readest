/**
 * Unit tests for `<IconButton />` — the SGTP §6.4 table-action icon button.
 *
 * Behavior covered:
 * - Renders a real `<button>` by default.
 * - When `as='a'` and `href` is provided, renders an anchor with `href` and `title` (tooltip).
 * - Disabled buttons swallow `onClick`.
 * - Disabled anchors render without an `href` so clicking does not navigate.
 * - Hover backdrop chrome from SGTP §6.4 (32x32 / radius 6 / `#FFF1E5`) is on
 *   the element.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import IconButton from '../../components/IconButton';

afterEach(() => {
  cleanup();
});

describe('<IconButton />', () => {
  it('renders a <button> with the icon and the tooltip on the title attribute', () => {
    render(
      <IconButton
        icon={<svg data-testid='ico-detail' />}
        tooltip='详情'
        onClick={() => undefined}
      />,
    );
    const btn = screen.getByRole('button', { name: '详情' });
    expect(btn.tagName).toBe('BUTTON');
    expect(btn.getAttribute('title')).toBe('详情');
    expect(screen.getByTestId('ico-detail')).toBeTruthy();
  });

  it('forwards onClick when enabled', () => {
    const onClick = vi.fn();
    render(<IconButton icon={<i />} tooltip='详情' onClick={onClick} />);
    fireEvent.click(screen.getByRole('button', { name: '详情' }));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('swallows onClick when disabled', () => {
    const onClick = vi.fn();
    render(<IconButton icon={<i />} tooltip='详情' onClick={onClick} disabled />);
    const btn = screen.getByRole('button', { name: '详情' });
    expect((btn as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(btn);
    expect(onClick).not.toHaveBeenCalled();
  });

  it('renders an <a> with href + title when as="a"', () => {
    render(
      <IconButton
        as='a'
        icon={<i data-testid='ico-dl' />}
        tooltip='下载'
        href='/opds/v1/books/abc/file'
      />,
    );
    const link = screen.getByRole('link', { name: '下载' });
    expect(link.tagName).toBe('A');
    expect((link as HTMLAnchorElement).getAttribute('href')).toBe('/opds/v1/books/abc/file');
    expect(link.getAttribute('title')).toBe('下载');
  });

  it('omits href when as="a" but disabled, so clicking does not navigate', () => {
    render(
      <IconButton as='a' icon={<i />} tooltip='下载' href='/opds/v1/books/abc/file' disabled />,
    );
    const link = screen.getByText('', { selector: 'a' });
    expect(link.getAttribute('href')).toBeNull();
    expect(link.getAttribute('aria-disabled')).toBe('true');
  });

  it('declares the SGTP §6.4 hover backdrop chrome (32x32, radius 6px, hover #FFF1E5)', () => {
    render(<IconButton icon={<i />} tooltip='详情' onClick={() => undefined} />);
    const btn = screen.getByRole('button', { name: '详情' });
    const className = btn.className;
    // 32x32 == w-8 / h-8, 6px == rounded-md, hover bg #FFF1E5.
    expect(className).toContain('w-8');
    expect(className).toContain('h-8');
    expect(className).toContain('rounded-md');
    expect(className).toMatch(/hover:bg-\[#FFF1E5\]/);
  });

  it('uses the SGTP table action icon colors (#61666B default, hover #FF7900)', () => {
    render(<IconButton icon={<i />} tooltip='详情' onClick={() => undefined} />);
    const className = screen.getByRole('button', { name: '详情' }).className;
    // SGTP §6.3 — table action icon default #61666B, hover #FF7900.
    expect(className).toMatch(/text-\[#61666B\]/);
    expect(className).toMatch(/hover:text-\[#FF7900\]/);
  });
});
