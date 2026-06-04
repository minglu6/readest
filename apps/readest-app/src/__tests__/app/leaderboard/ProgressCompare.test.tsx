/**
 * Tests for `ProgressCompare` — the personal week-over-week progress line on the
 * leaderboard page. Pins the three display states (up/down vs last week, first
 * week with activity, and the "not started" nudge) so the P0 personal-progress
 * mitigation copy doesn't silently regress.
 */
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/hooks/useTranslation', () => ({
  useTranslation: () => (key: string, options?: Record<string, string | number>) => {
    if (!options) return key;
    return key.replace(/{{(\w+)}}/g, (_match, name) => String(options[name] ?? ''));
  },
}));

import ProgressCompare from '@/app/leaderboard/components/ProgressCompare';

afterEach(cleanup);

describe('ProgressCompare', () => {
  it('shows an increase vs last week (up + rounded pct)', () => {
    render(<ProgressCompare selfCompare={{ thisWeekMs: 5_000_000, prevWeekMs: 4_000_000 }} />);
    expect(screen.getByText('Up 25% vs last week')).toBeTruthy();
  });

  it('shows a decrease vs last week (down + rounded pct)', () => {
    render(<ProgressCompare selfCompare={{ thisWeekMs: 3_000_000, prevWeekMs: 4_000_000 }} />);
    expect(screen.getByText('Down 25% vs last week')).toBeTruthy();
  });

  it('shows "same as last week" when totals are equal', () => {
    render(<ProgressCompare selfCompare={{ thisWeekMs: 4_000_000, prevWeekMs: 4_000_000 }} />);
    expect(screen.getByText('Same as last week')).toBeTruthy();
  });

  it('shows "New this week" when there is activity but no last-week baseline', () => {
    render(<ProgressCompare selfCompare={{ thisWeekMs: 3_600_000, prevWeekMs: 0 }} />);
    expect(screen.getByText('New this week')).toBeTruthy();
  });

  it('shows the encouraging nudge when nothing was read in either week', () => {
    render(<ProgressCompare selfCompare={{ thisWeekMs: 0, prevWeekMs: 0 }} />);
    expect(screen.getByText("Haven't started this week — open a book.")).toBeTruthy();
  });
});
