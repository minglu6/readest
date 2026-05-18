import { describe, expect, it } from 'vitest';
import { formatBytes, formatDateTime } from '../../libs/format';

describe('formatBytes', () => {
  it('returns — for null/undefined/NaN/negative', () => {
    expect(formatBytes(null)).toBe('—');
    expect(formatBytes(undefined)).toBe('—');
    expect(formatBytes(Number.NaN)).toBe('—');
    expect(formatBytes(-1)).toBe('—');
  });

  it('renders 0 as 0 B', () => {
    expect(formatBytes(0)).toBe('0 B');
  });

  it('renders small byte counts in B', () => {
    expect(formatBytes(500)).toBe('500 B');
  });

  it('renders kilobytes with two decimals under 10', () => {
    expect(formatBytes(1024)).toBe('1.00 KB');
    expect(formatBytes(2048)).toBe('2.00 KB');
  });

  it('renders megabytes with one decimal in the 10-100 band', () => {
    expect(formatBytes(15 * 1024 * 1024)).toBe('15.0 MB');
  });

  it('renders gigabytes', () => {
    expect(formatBytes(2 * 1024 * 1024 * 1024)).toBe('2.00 GB');
  });
});

describe('formatDateTime', () => {
  it('returns — for null/undefined/invalid', () => {
    expect(formatDateTime(null)).toBe('—');
    expect(formatDateTime(undefined)).toBe('—');
    expect(formatDateTime('not-a-date')).toBe('—');
  });

  it('formats a Date as YYYY-MM-DD HH:mm using local time', () => {
    const d = new Date(2026, 4, 18, 9, 30, 15); // May 18 2026 09:30:15 local
    expect(formatDateTime(d)).toBe('2026-05-18 09:30');
  });

  it('accepts an ISO string', () => {
    // We can't assert exact output without knowing the test runner's TZ,
    // but we can assert the shape.
    const out = formatDateTime('2026-05-18T00:00:00Z');
    expect(out).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
  });
});
