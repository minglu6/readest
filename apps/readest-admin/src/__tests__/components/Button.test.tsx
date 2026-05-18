/**
 * Unit tests for `<Button />` — the first SGTP atomic component used in
 * `apps/readest-admin`. The visual spec is documented in
 * `.trellis/spec/readest-admin/frontend/buttons-icons.md` (SGTP §7).
 *
 * What we verify (without snapshotting the entire class string):
 *
 * - It renders a real `<button>` with the children passed in.
 * - `variant="primary"` produces the SGTP filled-primary palette
 *   (`#FF9233` default fill → `#FFA859` hover → `#FF891F` active →
 *    `#FFDDBF` disabled, white text).
 * - `variant="secondary"` produces the SGTP outlined-secondary palette
 *   (border `#E1E1EA` / fill `#FFFFFF` / text `#353D50`, with the hover /
 *   active / disabled tones from §7.4).
 * - Disabled buttons still render with the disabled palette AND `disabled`
 *   attribute, and they swallow `onClick`.
 * - No `shadow` utility class leaks in — SGTP §7.5 forbids any box-shadow
 *   on buttons.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import Button from '../../components/Button';

afterEach(() => {
  cleanup();
});

describe('<Button />', () => {
  it('renders a <button> with the given children', () => {
    render(<Button>Save</Button>);
    const btn = screen.getByRole('button', { name: 'Save' });
    expect(btn.tagName).toBe('BUTTON');
  });

  it('defaults to the primary variant (filled main button)', () => {
    render(<Button>Default</Button>);
    const btn = screen.getByRole('button', { name: 'Default' });
    const className = btn.className;
    // SGTP §7.4 — filled primary default fill #FF9233 / white text.
    expect(className).toContain('bg-primary');
    expect(className).toContain('text-surface');
  });

  it('primary variant has the SGTP primary hover / active / disabled tokens', () => {
    render(<Button variant='primary'>Submit</Button>);
    const btn = screen.getByRole('button', { name: 'Submit' });
    const className = btn.className;
    // Hover (#FFA859), active (#FF891F) and disabled (#FFDDBF) live in
    // tokens.md as primary-hover / primary-active / primary-disabled.
    expect(className).toContain('hover:bg-primary-hover');
    expect(className).toContain('active:bg-primary-active');
    expect(className).toContain('disabled:bg-primary-disabled');
  });

  it('secondary variant uses the SGTP outlined-secondary palette', () => {
    render(<Button variant='secondary'>Cancel</Button>);
    const btn = screen.getByRole('button', { name: 'Cancel' });
    const className = btn.className;
    // SGTP §7.4 — border `#E1E1EA`, fill `#FFFFFF`, text `#353D50`.
    expect(className).toContain('border');
    expect(className).toContain('border-border');
    expect(className).toContain('bg-surface');
    expect(className).toContain('text-text-primary');
    // Hover (#F9F9FB) / active (#F2F3F7) / disabled (#F1F2F4 + #C4CBD4 text).
    expect(className).toMatch(/hover:bg-\[#F9F9FB\]/);
    expect(className).toMatch(/active:bg-\[#F2F3F7\]/);
    expect(className).toMatch(/disabled:bg-\[#F1F2F4\]/);
    expect(className).toContain('disabled:text-text-disabled-light');
  });

  it('forwards onClick when enabled', () => {
    const onClick = vi.fn();
    render(<Button onClick={onClick}>Run</Button>);
    fireEvent.click(screen.getByRole('button', { name: 'Run' }));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('swallows onClick when disabled', () => {
    const onClick = vi.fn();
    render(
      <Button onClick={onClick} disabled>
        Run
      </Button>,
    );
    const btn = screen.getByRole('button', { name: 'Run' });
    expect((btn as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(btn);
    expect(onClick).not.toHaveBeenCalled();
  });

  it('never emits a `shadow` class (SGTP §7.5 — buttons have no shadow)', () => {
    const { rerender } = render(<Button variant='primary'>P</Button>);
    expect(screen.getByRole('button').className).not.toMatch(/(^|\s)shadow(\s|$|-)/);
    rerender(<Button variant='secondary'>S</Button>);
    expect(screen.getByRole('button').className).not.toMatch(/(^|\s)shadow(\s|$|-)/);
  });

  it('uses the medium size by default (h-8 == 32px, rounded-md == 6px)', () => {
    // SGTP §7.2 — medium is the default size: 32px tall, 6px radius.
    render(<Button>Med</Button>);
    const className = screen.getByRole('button').className;
    expect(className).toContain('h-8');
    expect(className).toContain('rounded-md');
  });
});
