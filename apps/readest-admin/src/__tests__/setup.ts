/**
 * Vitest setup — runs before every test file.
 *
 * Mocks `next/navigation` and `next/link` so client components that call
 * `useRouter()` / render `<Link />` work under jsdom without spinning up
 * the full App Router runtime.
 */
import { vi } from 'vitest';

vi.mock('next/navigation', () => ({
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
    back: vi.fn(),
    forward: vi.fn(),
    refresh: vi.fn(),
    prefetch: vi.fn(),
  }),
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(),
  notFound: () => {
    throw new Error('notFound() called in test');
  },
}));
