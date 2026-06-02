import type { NextApiRequest, NextApiResponse } from 'next';
import { NextRequest, NextResponse } from 'next/server';
import { verifySsoAccessToken } from '@/utils/access';
import { getSupabaseAdmin } from '@/utils/supabaseAdmin';
import { runMiddleware, corsAllMethods } from '@/utils/cors';
import { clampDurationMs } from '@/libs/readingSession';

/**
 * Reading-session ingest endpoint (Epic C2 of task `06-02-platform-uplift`).
 *
 *   POST /api/reading-sessions
 *     - 401 when bearer token missing / invalid
 *     - 400 when the body is malformed (missing book_hash / non-positive
 *       duration / unparseable started_at)
 *     - 200 when valid; inserts one `reading_sessions` row keyed on the
 *       authenticated user's `userNo` (column `user_id`).
 *     - 500 on supabase failure.
 *
 * Auth + data-ownership follow this fork's existing pattern (see
 * `src/pages/api/sync.ts` / `src/pages/api/user/registry.ts`):
 * `verifySsoAccessToken` resolves the SSO identity (dev short-circuits the
 * fixed `mock-dev-token`), then a service-role client writes the row scoped to
 * `user_id = identity.userNo`. This fork does NOT use Supabase RLS.
 *
 * Anti-abuse: `duration_ms` is clamped to [0, 24h] server-side; a session
 * that clamps to 0 is rejected as a 400 (the client already filters sub-5s
 * sessions, so a 0 here means a bogus payload).
 */

const errorResponse = (status: number, message: string) =>
  NextResponse.json({ ok: false, error: message }, { status });

interface ReadingSessionBody {
  book_hash?: unknown;
  meta_hash?: unknown;
  duration_ms?: unknown;
  started_at?: unknown;
  ended_at?: unknown;
  pages_read?: unknown;
}

const parseTimestamp = (value: unknown): string | null => {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const ms = typeof value === 'number' ? value : Date.parse(value);
  if (!Number.isFinite(ms)) return null;
  return new Date(ms).toISOString();
};

export async function POST(req: NextRequest) {
  const authHeader = req.headers.get('authorization');
  if (!authHeader) {
    return errorResponse(401, 'Not authenticated');
  }
  const token = authHeader.replace('Bearer ', '');
  if (!token) {
    return errorResponse(401, 'Not authenticated');
  }
  const identity = await verifySsoAccessToken(token);
  if (!identity) {
    return errorResponse(401, 'Not authenticated');
  }

  let body: ReadingSessionBody;
  try {
    body = (await req.json()) as ReadingSessionBody;
  } catch {
    return errorResponse(400, 'Invalid JSON body');
  }

  const bookHash = typeof body.book_hash === 'string' ? body.book_hash : '';
  if (!bookHash) {
    return errorResponse(400, 'book_hash is required');
  }

  const rawDuration =
    typeof body.duration_ms === 'number' ? body.duration_ms : Number(body.duration_ms);
  const durationMs = clampDurationMs(rawDuration);
  if (durationMs <= 0) {
    return errorResponse(400, 'duration_ms must be a positive number');
  }

  const startedAt = parseTimestamp(body.started_at);
  if (!startedAt) {
    return errorResponse(400, 'started_at must be a valid timestamp');
  }
  const endedAt = parseTimestamp(body.ended_at);

  const metaHash = typeof body.meta_hash === 'string' ? body.meta_hash : null;
  const pagesRead =
    typeof body.pages_read === 'number' && Number.isFinite(body.pages_read)
      ? Math.trunc(body.pages_read)
      : null;

  const supabase = getSupabaseAdmin();
  const { error } = await supabase.from('reading_sessions').insert({
    user_id: identity.userNo,
    book_hash: bookHash,
    meta_hash: metaHash,
    duration_ms: durationMs,
    started_at: startedAt,
    ended_at: endedAt,
    pages_read: pagesRead,
  });

  if (error) {
    console.error('[reading-sessions] insert failed', { userNo: identity.userNo, error });
    return errorResponse(500, error.message || 'Unknown error');
  }

  return NextResponse.json({ ok: true, durationMs }, { status: 200 });
}

const handler = async (req: NextApiRequest, res: NextApiResponse) => {
  if (!req.url) {
    return res.status(400).json({ error: 'Invalid request URL' });
  }

  const protocol = process.env['PROTOCOL'] || 'http';
  const host = process.env['HOST'] || 'localhost:3000';
  const url = new URL(req.url, `${protocol}://${host}`);

  await runMiddleware(req, res, corsAllMethods);

  if (req.method !== 'POST') {
    res.setHeader('Allow', ['POST']);
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  try {
    const nextReq = new NextRequest(url.toString(), {
      headers: new Headers(req.headers as Record<string, string>),
      method: 'POST',
      body: JSON.stringify(req.body),
    });
    const response = await POST(nextReq);

    res.status(response.status);
    response.headers.forEach((value, key) => {
      res.setHeader(key, value);
    });
    const arrayBuffer = await response.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);
    res.send(buffer);
  } catch (error) {
    console.error('Error processing /api/reading-sessions request:', error);
    res.status(500).json({ ok: false, error: 'Internal Server Error' });
  }
};

export default handler;
