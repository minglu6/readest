import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/react';

import AddToShelfAlert from '@/app/reader/components/AddToShelfAlert';

vi.mock('@/hooks/useTranslation', () => ({
  // key-as-content: interpolate {{title}} so the title-bearing message renders.
  useTranslation: () => (s: string, opts?: Record<string, unknown>) =>
    opts && typeof opts['title'] === 'string' ? s.replace('{{title}}', opts['title'] as string) : s,
}));

vi.mock('@/hooks/useKeyDownActions', () => ({
  useKeyDownActions: () => ({ current: null }),
}));

// Render the portal contents inline so the buttons are queryable.
vi.mock('@/components/ModalPortal', () => ({
  __esModule: true,
  default: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

afterEach(() => cleanup());

describe('AddToShelfAlert', () => {
  it('renders the add-to-shelf question with the book title', () => {
    const { getByText } = render(
      <AddToShelfAlert bookTitle='Sunshine 093' onAdd={vi.fn()} onSkip={vi.fn()} />,
    );
    expect(getByText('Add to Shelf?')).toBeTruthy();
    expect(getByText('Add "Sunshine 093" to your shelf so you can find it later?')).toBeTruthy();
  });

  it('falls back to the generic message when no title is provided', () => {
    const { getByText } = render(<AddToShelfAlert onAdd={vi.fn()} onSkip={vi.fn()} />);
    expect(getByText('Add this book to your shelf so you can find it later?')).toBeTruthy();
  });

  it('calls onAdd when the "Add to Shelf" button is clicked', () => {
    const onAdd = vi.fn();
    const onSkip = vi.fn();
    const { getByText } = render(<AddToShelfAlert bookTitle='B' onAdd={onAdd} onSkip={onSkip} />);
    fireEvent.click(getByText('Add to Shelf'));
    expect(onAdd).toHaveBeenCalledTimes(1);
    expect(onSkip).not.toHaveBeenCalled();
  });

  it('calls onSkip when the "Not Now" button is clicked', () => {
    const onAdd = vi.fn();
    const onSkip = vi.fn();
    const { getByText } = render(<AddToShelfAlert bookTitle='B' onAdd={onAdd} onSkip={onSkip} />);
    fireEvent.click(getByText('Not Now'));
    expect(onSkip).toHaveBeenCalledTimes(1);
    expect(onAdd).not.toHaveBeenCalled();
  });
});
