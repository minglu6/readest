/**
 * Tests for the leaderboard page's P0 additions: the transparency notice, the
 * Everyone/My-Department scope switch (which drives a scoped re-fetch via the
 * hook), the department selector, the no-department empty state, and the
 * scope-aware rank wording. Child presentational components are mocked so the
 * test focuses on the page's own wiring.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

import type { LeaderboardResponse } from '@/libs/leaderboard';

vi.mock('@/hooks/useTranslation', () => ({
  useTranslation: () => (key: string, options?: Record<string, string | number>) => {
    if (!options) return key;
    return key.replace(/{{(\w+)}}/g, (_match, name) => String(options[name] ?? ''));
  },
}));

vi.mock('@/hooks/useTheme', () => ({ useTheme: () => {} }));

const routerStub = { push: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => routerStub }));
vi.mock('@/utils/nav', () => ({ navigateToLibrary: vi.fn() }));

vi.mock('@/context/EnvContext', () => ({
  useEnv: () => ({ appService: { hasRoundedWindow: false } }),
}));
vi.mock('@/context/AuthContext', () => ({
  useAuth: () => ({ token: 'tok', user: { userNo: 'u-1' } }),
}));
vi.mock('@/store/themeStore', () => ({
  useThemeStore: () => ({ safeAreaInsets: { top: 0 }, isRoundedWindow: false }),
}));

vi.mock('@/components/Toast', () => ({ Toast: () => null }));
vi.mock('@/app/leaderboard/components/LeaderboardHeader', () => ({ default: () => null }));
vi.mock('@/app/leaderboard/components/ReadingRing', () => ({
  default: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock('@/app/leaderboard/components/ProgressCompare', () => ({
  default: () => <div data-testid='progress-compare' />,
}));
vi.mock('@/app/leaderboard/components/LeaderboardList', () => ({
  default: ({ entries }: { entries: unknown[] }) => (
    <div data-testid='list'>{entries.length} rows</div>
  ),
}));

const fetchLeaderboardMock = vi.fn();
vi.mock('@/libs/leaderboard', async () => {
  const actual = await vi.importActual<typeof import('@/libs/leaderboard')>('@/libs/leaderboard');
  return { ...actual, fetchLeaderboard: (...args: unknown[]) => fetchLeaderboardMock(...args) };
});

import LeaderboardPage from '@/app/leaderboard/page';

const makeResponse = (overrides: Partial<LeaderboardResponse> = {}): LeaderboardResponse => ({
  period: 'week',
  scope: 'all',
  department: null,
  availableDepartments: [],
  entries: [],
  self: { rank: 3, totalMs: 100, booksCount: 1 },
  selfCompare: { thisWeekMs: 100, prevWeekMs: 0 },
  ...overrides,
});

afterEach(() => {
  cleanup();
  fetchLeaderboardMock.mockReset();
  routerStub.push.mockReset();
});

describe('LeaderboardPage (P0 mitigations)', () => {
  beforeEach(() => {
    fetchLeaderboardMock.mockResolvedValue(makeResponse());
  });

  it('renders the transparency notice', async () => {
    render(<LeaderboardPage />);
    await waitFor(() => {
      expect(
        screen.getByText(/Only the duration is counted — never which book you read/),
      ).toBeTruthy();
    });
  });

  it('renders the personal-progress card', async () => {
    render(<LeaderboardPage />);
    await waitFor(() => expect(screen.getByTestId('progress-compare')).toBeTruthy());
  });

  it('defaults to the global board and shows the global rank wording', async () => {
    render(<LeaderboardPage />);
    await waitFor(() => expect(screen.getByText('Your weekly rank: #3')).toBeTruthy());
    expect(fetchLeaderboardMock).toHaveBeenCalledWith('week', 'all', undefined);
  });

  it('switching to My Department re-fetches the dept board and updates rank wording', async () => {
    fetchLeaderboardMock.mockResolvedValueOnce(makeResponse());
    fetchLeaderboardMock.mockResolvedValue(
      makeResponse({ scope: 'dept', department: 'ENG', availableDepartments: ['ENG'] }),
    );

    render(<LeaderboardPage />);
    await waitFor(() => expect(screen.getByText('Your weekly rank: #3')).toBeTruthy());

    fireEvent.click(screen.getByRole('button', { name: 'My Department' }));

    await waitFor(() =>
      expect(fetchLeaderboardMock).toHaveBeenLastCalledWith('week', 'dept', undefined),
    );
    await waitFor(() =>
      expect(screen.getByText('Your weekly rank in your department: #3')).toBeTruthy(),
    );
  });

  it('shows a friendly empty state when the viewer has no department', async () => {
    fetchLeaderboardMock.mockResolvedValueOnce(makeResponse());
    fetchLeaderboardMock.mockResolvedValue(
      makeResponse({ scope: 'dept', department: null, availableDepartments: [], entries: [] }),
    );

    render(<LeaderboardPage />);
    await waitFor(() => expect(screen.getByText('Your weekly rank: #3')).toBeTruthy());

    fireEvent.click(screen.getByRole('button', { name: 'My Department' }));

    await waitFor(() =>
      expect(
        screen.getByText("You're not in a department yet, so there's no department board."),
      ).toBeTruthy(),
    );
  });

  it('shows a department selector when the viewer belongs to multiple departments', async () => {
    fetchLeaderboardMock.mockResolvedValueOnce(makeResponse());
    fetchLeaderboardMock.mockResolvedValue(
      makeResponse({ scope: 'dept', department: 'ENG', availableDepartments: ['ENG', 'HR'] }),
    );

    render(<LeaderboardPage />);
    await waitFor(() => expect(screen.getByText('Your weekly rank: #3')).toBeTruthy());

    fireEvent.click(screen.getByRole('button', { name: 'My Department' }));

    await waitFor(() => expect(screen.getByRole('button', { name: 'HR' })).toBeTruthy());

    fireEvent.click(screen.getByRole('button', { name: 'HR' }));
    await waitFor(() =>
      expect(fetchLeaderboardMock).toHaveBeenLastCalledWith('week', 'dept', 'HR'),
    );
  });
});
