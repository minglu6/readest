import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import LibrarySkeleton from '@/app/library/components/LibrarySkeleton';

afterEach(() => {
  cleanup();
});

describe('LibrarySkeleton', () => {
  it('renders a busy status region with the default number of placeholder cards', () => {
    const { container } = render(<LibrarySkeleton />);

    const status = screen.getByRole('status');
    expect(status.getAttribute('aria-busy')).toBe('true');
    // Each placeholder card carries a cover-shaped element with bookitem-main.
    expect(container.querySelectorAll('.bookitem-main').length).toBe(12);
  });

  it('honors a custom card count', () => {
    const { container } = render(<LibrarySkeleton count={4} />);
    expect(container.querySelectorAll('.bookitem-main').length).toBe(4);
  });
});
