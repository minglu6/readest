/**
 * Unit tests for `<SecrecyBadge />` — admin business badge that renders the
 * SGTP §3.1 functional-color severity ladder for the 4-tier secrecy enum
 * (`SECRECY_LEVELS` in `libs/business.ts`).
 *
 * The component intentionally **does not** reuse `<StatusTag />`'s variants
 * — the StatusTag palette is reserved for transient process state (waiting,
 * processing, etc.), while secrecy is a long-lived classification with a
 * different semantic axis. Sharing the same chrome but with a distinct
 * palette is the SGTP-compliant way to keep both axes legible.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import SecrecyBadge from '../../components/SecrecyBadge';
import { getSecrecyLabel } from '../../libs/business';

afterEach(() => {
  cleanup();
});

// Labels are derived from `getSecrecyLabel()` so the single source of truth
// is in `libs/business.ts`. The lint-grep contract in `business-glossary.md`
// then succeeds for everything except `business.ts` itself.

describe('<SecrecyBadge />', () => {
  it('renders the success palette at level 0', () => {
    render(<SecrecyBadge level={0} />);
    const badge = screen.getByText(getSecrecyLabel(0));
    const className = badge.className;
    expect(className).toMatch(/bg-\[#E9F6F0\]/);
    expect(className).toMatch(/text-\[#47B881\]/);
  });

  it('renders the cancelled palette at level 1', () => {
    render(<SecrecyBadge level={1} />);
    const badge = screen.getByText(getSecrecyLabel(1));
    const className = badge.className;
    expect(className).toMatch(/bg-\[#EDEFF4\]/);
    expect(className).toMatch(/text-\[#999999\]/);
  });

  it('renders the waiting palette at level 2', () => {
    render(<SecrecyBadge level={2} />);
    const badge = screen.getByText(getSecrecyLabel(2));
    const className = badge.className;
    expect(className).toMatch(/bg-\[#FFF9EC\]/);
    expect(className).toMatch(/text-\[#FFAD0D\]/);
  });

  it('renders the error palette at level 3', () => {
    render(<SecrecyBadge level={3} />);
    const badge = screen.getByText(getSecrecyLabel(3));
    const className = badge.className;
    expect(className).toMatch(/bg-\[#FFF0E5\]/);
    expect(className).toMatch(/text-\[#F64C4C\]/);
  });

  it('all variants share the SGTP §8.8 chrome (h-6 / rounded-sm / text-body-sm)', () => {
    render(<SecrecyBadge level={2} />);
    const className = screen.getByText(getSecrecyLabel(2)).className;
    expect(className).toContain('h-6');
    expect(className).toContain('rounded-sm');
    expect(className).toContain('text-body-sm');
    expect(className).toContain('px-2');
  });
});
