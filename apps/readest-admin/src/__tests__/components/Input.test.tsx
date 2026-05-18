/**
 * Unit tests for `<Input />` — the SGTP §9.1 input atom.
 *
 * Visual contract:
 * - Medium (default) is 32px tall (`h-8`), 6px radius (`rounded-md`), 1px border.
 * - 7-state palette (default / hover / focus / typing / error / disabled / completed).
 * - Focus + typing states emit the SGTP-spec `0 0 0 3px #FFF1E5` ring shadow —
 *   this is the **only** non-button place SGTP allows a box-shadow (§9.1 box-shadow).
 * - Error message renders directly below the control, 12px / `#F64C4C`.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import Input from '../../components/Input';

afterEach(() => {
  cleanup();
});

describe('<Input />', () => {
  it('renders a controlled <input> with the given value and placeholder', () => {
    const onChange = vi.fn();
    render(<Input value='hello' onChange={onChange} placeholder='搜索…' />);
    const input = screen.getByPlaceholderText('搜索…') as HTMLInputElement;
    expect(input.tagName).toBe('INPUT');
    expect(input.value).toBe('hello');
  });

  it('emits onChange when the user types', () => {
    const onChange = vi.fn();
    render(<Input value='' onChange={onChange} placeholder='搜索…' />);
    const input = screen.getByPlaceholderText('搜索…');
    fireEvent.change(input, { target: { value: 'abc' } });
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('uses medium size by default (h-8 == 32px, rounded-md == 6px)', () => {
    render(<Input value='' onChange={() => undefined} />);
    const input = screen.getByRole('textbox');
    const className = input.className;
    // SGTP §9.1 — medium: 32px tall, 6px radius.
    expect(className).toContain('h-8');
    expect(className).toContain('rounded-md');
    // SGTP §9.1 — 1px border.
    expect(className).toContain('border');
  });

  it('applies the default-state border & text tokens', () => {
    render(<Input value='' onChange={() => undefined} />);
    const className = screen.getByRole('textbox').className;
    // SGTP §9.1 — default border #E1E1EA, default text #A0AEC0.
    expect(className).toContain('border-border');
    // We use a custom placeholder color via arbitrary value or token alias.
    expect(className).toMatch(/placeholder:text-text-tip/);
  });

  it('shows error border and message when `error` prop is set', () => {
    render(<Input value='' onChange={() => undefined} error='必填项' />);
    const input = screen.getByRole('textbox');
    expect(input.className).toMatch(/border-error/);
    // Error message rendered directly below.
    const msg = screen.getByText('必填项');
    expect(msg.tagName).toBe('P');
    expect(msg.className).toMatch(/text-error/);
    expect(msg.className).toMatch(/text-caption/);
  });

  it('renders disabled state with the SGTP disabled palette', () => {
    render(<Input value='' onChange={() => undefined} disabled />);
    const input = screen.getByRole('textbox') as HTMLInputElement;
    expect(input.disabled).toBe(true);
    expect(input.className).toMatch(/bg-\[#F1F2F4\]/);
    expect(input.className).toMatch(/disabled:cursor-not-allowed/);
  });

  it('declares the SGTP focus / typing ring via focus:shadow utility', () => {
    render(<Input value='' onChange={() => undefined} />);
    const className = screen.getByRole('textbox').className;
    // SGTP §9.1 box-shadow: `0 0 0 3px #FFF1E5` on focus + typing. Encoded as a
    // Tailwind arbitrary value class so it ships only on the input, never on
    // buttons (SGTP §7.5 forbids button shadows).
    expect(className).toMatch(/focus:shadow-\[0_0_0_3px_#FFF1E5\]/);
  });
});
