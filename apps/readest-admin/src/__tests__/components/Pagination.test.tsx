/**
 * Unit tests for `<Pagination />` — SGTP §8.7 pagination atom.
 *
 * Behavior covered:
 * - Renders nothing when there are no pages (total <= 0).
 * - "Prev" disabled on page 1; "Next" disabled on the last page.
 * - Clicking a page number triggers `onChange(next)`.
 * - Jump input emits `onJump(page)` on Enter when the value is a valid page.
 * - Invalid jump values (NaN, < 1, > totalPages) do NOT fire `onJump`.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import Pagination from '../../components/Pagination';

afterEach(() => {
  cleanup();
});

describe('<Pagination />', () => {
  it('renders nothing when total is 0', () => {
    const { container } = render(
      <Pagination current={1} total={0} pageSize={10} onChange={() => undefined} />,
    );
    expect(container.firstChild).toBeNull();
  });

  it('disables Prev on the first page and Next on the last page', () => {
    const onChange = vi.fn();
    const { rerender } = render(
      <Pagination current={1} total={25} pageSize={10} onChange={onChange} />,
    );
    const prev = screen.getByRole('button', { name: /上一页/ });
    expect((prev as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(prev);
    expect(onChange).not.toHaveBeenCalled();

    rerender(<Pagination current={3} total={25} pageSize={10} onChange={onChange} />);
    const next = screen.getByRole('button', { name: /下一页/ });
    expect((next as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(next);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('emits onChange(page) when clicking a page-number button', () => {
    const onChange = vi.fn();
    render(<Pagination current={1} total={25} pageSize={10} onChange={onChange} />);
    // 3 pages for total=25/pageSize=10 — buttons "1" / "2" / "3" render.
    fireEvent.click(screen.getByRole('button', { name: '2' }));
    expect(onChange).toHaveBeenCalledWith(2);
  });

  it('emits onChange when clicking Prev / Next', () => {
    const onChange = vi.fn();
    render(<Pagination current={2} total={25} pageSize={10} onChange={onChange} />);
    fireEvent.click(screen.getByRole('button', { name: /上一页/ }));
    expect(onChange).toHaveBeenCalledWith(1);
    fireEvent.click(screen.getByRole('button', { name: /下一页/ }));
    expect(onChange).toHaveBeenCalledWith(3);
  });

  it('jump input emits onJump on Enter when value is valid', () => {
    const onChange = vi.fn();
    const onJump = vi.fn();
    render(<Pagination current={1} total={50} pageSize={10} onChange={onChange} onJump={onJump} />);
    const input = screen.getByRole('textbox') as HTMLInputElement;
    fireEvent.change(input, { target: { value: '4' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onJump).toHaveBeenCalledWith(4);
  });

  it('jump input ignores invalid values (NaN / out-of-range)', () => {
    const onJump = vi.fn();
    render(
      <Pagination
        current={1}
        total={20}
        pageSize={10}
        onChange={() => undefined}
        onJump={onJump}
      />,
    );
    const input = screen.getByRole('textbox') as HTMLInputElement;

    fireEvent.change(input, { target: { value: 'abc' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onJump).not.toHaveBeenCalled();

    fireEvent.change(input, { target: { value: '0' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onJump).not.toHaveBeenCalled();

    fireEvent.change(input, { target: { value: '99' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onJump).not.toHaveBeenCalled();
  });

  it('aligns to the right (SGTP §8.7 — pagination is right-bottom fixed)', () => {
    const { container } = render(
      <Pagination current={1} total={25} pageSize={10} onChange={() => undefined} />,
    );
    const root = container.firstChild as HTMLElement;
    expect(root.className).toContain('justify-end');
  });

  it('falls back to onChange when onJump is not provided', () => {
    const onChange = vi.fn();
    render(<Pagination current={1} total={50} pageSize={10} onChange={onChange} />);
    const input = screen.getByRole('textbox') as HTMLInputElement;
    fireEvent.change(input, { target: { value: '3' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onChange).toHaveBeenCalledWith(3);
  });
});
