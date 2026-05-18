/**
 * Unit tests for `<StatusTag />` — SGTP §8.8 status tag.
 *
 * One component, five variants, one chrome (24px / radius 4px / 14px / px-1).
 * Each variant maps to a SGTP-defined background + text color. The component
 * is registered for P1-3 even though the books-list page does not consume it
 * yet (the conversion-jobs page coming up in P1-x will).
 */
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import StatusTag from '../../components/StatusTag';

afterEach(() => {
  cleanup();
});

describe('<StatusTag />', () => {
  it('renders children inside the tag', () => {
    render(<StatusTag variant='waiting'>等待中</StatusTag>);
    expect(screen.getByText('等待中')).toBeTruthy();
  });

  it('shares the same SGTP chrome regardless of variant (24px / 4px / 14px / px-2 == 8px)', () => {
    render(<StatusTag variant='success'>成功</StatusTag>);
    const className = screen.getByText('成功').className;
    // SGTP §8.8 — h-6 == 24px, rounded-sm == 4px, body-sm == 14px,
    // px-2 == 8px horizontal padding.
    expect(className).toContain('h-6');
    expect(className).toContain('rounded-sm');
    expect(className).toContain('text-body-sm');
    expect(className).toContain('px-2');
  });

  it('applies the SGTP waiting palette', () => {
    render(<StatusTag variant='waiting'>等待中</StatusTag>);
    const className = screen.getByText('等待中').className;
    // SGTP §8.8 waiting: bg `#FFF9EC`, text `#FFAD0D`.
    expect(className).toMatch(/bg-\[#FFF9EC\]/);
    expect(className).toMatch(/text-\[#FFAD0D\]/);
  });

  it('applies the SGTP processing palette', () => {
    render(<StatusTag variant='processing'>处理中</StatusTag>);
    const className = screen.getByText('处理中').className;
    // SGTP §8.8 processing: bg `#ECF4FE`, text `#2F80EB`.
    expect(className).toMatch(/bg-\[#ECF4FE\]/);
    expect(className).toMatch(/text-\[#2F80EB\]/);
  });

  it('applies the SGTP success palette', () => {
    render(<StatusTag variant='success'>成功</StatusTag>);
    const className = screen.getByText('成功').className;
    // SGTP §8.8 success: bg `#E9F6F0`, text `#47B881`.
    expect(className).toMatch(/bg-\[#E9F6F0\]/);
    expect(className).toMatch(/text-\[#47B881\]/);
  });

  it('applies the SGTP error palette', () => {
    render(<StatusTag variant='error'>失败</StatusTag>);
    const className = screen.getByText('失败').className;
    // SGTP §8.8 error: bg `#FFF0E5`, text `#F64C4C`.
    expect(className).toMatch(/bg-\[#FFF0E5\]/);
    expect(className).toMatch(/text-\[#F64C4C\]/);
  });

  it('applies the SGTP cancelled palette', () => {
    render(<StatusTag variant='cancelled'>已取消</StatusTag>);
    const className = screen.getByText('已取消').className;
    // SGTP §8.8 cancelled: bg `#EDEFF4`, text `#999999`.
    expect(className).toMatch(/bg-\[#EDEFF4\]/);
    expect(className).toMatch(/text-\[#999999\]/);
  });
});
