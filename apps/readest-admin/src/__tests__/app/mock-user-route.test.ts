/**
 * Tests for `POST /api/admin/mock-user` — the cookie-write endpoint that
 * powers the AdminLayout user-switcher dropdown.
 *
 * Pure handler tests — no DB needed because the route only consults the
 * static `MOCK_USERS` table in `auth.ts`.
 */
import { describe, expect, it } from 'vitest';
import { POST, DELETE } from '../../app/api/admin/mock-user/route';

describe('POST /api/admin/mock-user', () => {
  it('400s when no body is supplied', async () => {
    const req = new Request('http://localhost/api/admin/mock-user', { method: 'POST' });
    const res = await POST(req);
    expect(res.status).toBe(400);
  });

  it('400s when userCode is empty', async () => {
    const req = new Request('http://localhost/api/admin/mock-user', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ userCode: '   ' }),
    });
    const res = await POST(req);
    expect(res.status).toBe(400);
  });

  it('400s for an unknown user', async () => {
    const req = new Request('http://localhost/api/admin/mock-user', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ userCode: 'mallory' }),
    });
    const res = await POST(req);
    expect(res.status).toBe(400);
    const body = (await res.json()) as { message?: string };
    expect(body.message).toContain('mallory');
  });

  it('sets the mock-user cookie when given a known user', async () => {
    const req = new Request('http://localhost/api/admin/mock-user', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ userCode: 'alice' }),
    });
    const res = await POST(req);
    expect(res.status).toBe(200);
    const setCookie = res.headers.get('set-cookie') ?? '';
    expect(setCookie).toContain('mock-user=alice');
    expect(setCookie.toLowerCase()).toContain('path=/');
    expect(setCookie.toLowerCase()).toContain('samesite=lax');
  });
});

describe('DELETE /api/admin/mock-user', () => {
  it('clears the cookie', async () => {
    const res = await DELETE();
    expect(res.status).toBe(200);
    const setCookie = res.headers.get('set-cookie') ?? '';
    expect(setCookie.toLowerCase()).toContain('mock-user=');
    // Max-Age=0 is how next.js clears the cookie.
    expect(setCookie.toLowerCase()).toContain('max-age=0');
  });
});
