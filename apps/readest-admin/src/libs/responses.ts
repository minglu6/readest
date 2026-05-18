import { NextResponse } from 'next/server';

/** Canonical 401 response — same shape regardless of where it's raised. */
export function unauthorizedResponse(): NextResponse {
  return NextResponse.json(
    { error: 'unauthorized', message: 'Missing or invalid X-Mock-User header' },
    { status: 401 },
  );
}

export function notFoundResponse(message = 'not found'): NextResponse {
  return NextResponse.json({ error: 'not_found', message }, { status: 404 });
}

export function badRequestResponse(message: string): NextResponse {
  return NextResponse.json({ error: 'bad_request', message }, { status: 400 });
}

export function forbiddenResponse(message = 'forbidden'): NextResponse {
  return NextResponse.json({ error: 'forbidden', message }, { status: 403 });
}
