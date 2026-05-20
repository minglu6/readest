import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import LibraryEmptyState from '@/app/library/components/LibraryEmptyState';

vi.mock('@/hooks/useTranslation', () => ({
  useTranslation: () => (key: string, options?: Record<string, string | number>) => {
    if (!options) return key;
    return key.replace(/{{(\w+)}}/g, (_match, name) => String(options[name] ?? ''));
  },
}));

const useAuthMock = vi.fn();
vi.mock('@/context/AuthContext', () => ({
  useAuth: () => useAuthMock(),
}));

const navigateToLoginMock = vi.fn();
const routerStub = { push: vi.fn(), replace: vi.fn(), back: vi.fn() };
vi.mock('@/hooks/useAppRouter', () => ({
  useAppRouter: () => routerStub,
}));
vi.mock('@/utils/nav', () => ({
  navigateToLogin: (...args: unknown[]) => navigateToLoginMock(...args),
}));

const useEnvMock = vi.fn();
vi.mock('@/context/EnvContext', () => ({
  useEnv: () => useEnvMock(),
}));

afterEach(() => {
  cleanup();
  useAuthMock.mockReset();
  navigateToLoginMock.mockReset();
  useEnvMock.mockReset();
});

describe('LibraryEmptyState (readonly deployment — useImportEnabled() === false)', () => {
  // In the iSungrow private deployment, useImportEnabled is hardcoded
  // `false`, so the empty state shows "Waiting for admin to upload
  // books" instead of the import CTA. These tests pin that behavior;
  // if the gate ever becomes runtime-configurable, the matrix of
  // (import enabled, mobile, logged in) needs to be re-tested.

  it('shows title and admin-waiting copy and no Import button when logged out on desktop', () => {
    useEnvMock.mockReturnValue({ appService: { isMobile: false } });
    useAuthMock.mockReturnValue({ user: null });
    render(<LibraryEmptyState onImport={vi.fn()} />);

    expect(screen.getByRole('heading', { name: 'Start your library' })).toBeTruthy();
    expect(screen.getByText('Waiting for admin to upload books')).toBeTruthy();
    expect(screen.queryByText(/drop a book anywhere on this window/i)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Import Books' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Sign in to sync your library' })).toBeTruthy();
  });

  it('shows admin-waiting copy on mobile too (no device-specific phrasing)', () => {
    useEnvMock.mockReturnValue({ appService: { isMobile: true } });
    useAuthMock.mockReturnValue({ user: null });
    render(<LibraryEmptyState onImport={vi.fn()} />);

    expect(screen.getByText('Waiting for admin to upload books')).toBeTruthy();
    expect(screen.queryByText(/pick a book from your device/i)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Import Books' })).toBeNull();
  });

  it('hides the sign-in CTA when the user is logged in', () => {
    useEnvMock.mockReturnValue({ appService: { isMobile: false } });
    useAuthMock.mockReturnValue({ user: { id: 'stub-user' } });
    render(<LibraryEmptyState onImport={vi.fn()} />);

    expect(screen.queryByRole('button', { name: 'Import Books' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Sign in to sync your library' })).toBeNull();
  });
});
