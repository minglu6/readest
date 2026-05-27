import { NextResponse } from 'next/server';
import { getUserPermissionsByUserNo } from '@/libs/auth';
import type { SungrowJwtResponse } from './sungrow-bff';

const SSO_COOKIE_NAMES = ['sso-access-token', 'sso-refresh-token', 'sso-user'] as const;

export async function rejectIfNotAdminUser(
  identity: SungrowJwtResponse,
): Promise<NextResponse | null> {
  const user = await getUserPermissionsByUserNo(identity.userNo);
  if (user) return null;

  const response = NextResponse.json(
    { error: 'unauthorized_admin' },
    {
      status: 403,
      headers: { 'Cache-Control': 'private, no-store' },
    },
  );
  for (const name of SSO_COOKIE_NAMES) {
    response.cookies.set(name, '', {
      httpOnly: name === 'sso-refresh-token',
      path: '/',
      sameSite: 'lax',
      maxAge: 0,
      secure: process.env['NODE_ENV'] === 'production',
    });
  }
  return response;
}
