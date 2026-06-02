import type { NextApiRequest, NextApiResponse } from 'next';
import { NextRequest, NextResponse } from 'next/server';
import { verifySsoAccessToken } from '@/utils/access';
import { getSupabaseAdmin } from '@/utils/supabaseAdmin';
import { runMiddleware, corsAllMethods } from '@/utils/cors';
import {
  clampLimit,
  maskUserId,
  parsePeriod,
  periodSince,
  type LeaderboardEntry,
  type LeaderboardResponse,
  type LeaderboardSelf,
} from '@/libs/leaderboard';

/**
 * Reading-time leaderboard endpoint (Epic C3 of task `06-02-platform-uplift`).
 *
 *   GET /api/reading-leaderboard?period=week|all[&limit=N]
 *     - 401 when bearer token missing / invalid
 *     - 200 with { period, entries[], self } on success
 *     - 500 on supabase failure
 *
 * Decision: 全站实名 (full-roster, real-name) leaderboard, weekly + all-time,
 * and every viewer can always see their own rank — even outside the Top-N.
 *
 * Auth + data model follow this fork's existing pattern
 * (`/api/reading-sessions`, `/api/sync`): `verifySsoAccessToken` resolves the
 * SSO identity (dev short-circuits the fixed `mock-dev-token`), then a
 * service-role client runs the aggregation. This fork does NOT use RLS — the
 * board is intentionally cross-user (public roster), so there's no per-user
 * scoping on the list query; only `self` is filtered to `identity.userNo`.
 *
 * Aggregation lives in two Postgres RPCs (migration 0004): `reading_leaderboard`
 * (Top-N `SUM(duration_ms)` GROUP BY user_id, LEFT JOIN user_registry for the
 * real name) and `reading_user_rank` (the viewer's own total + RANK() even when
 * they're below the Top-N cut). `period=week` passes a now-7d `p_since`;
 * `period=all` passes `null`.
 */

const errorResponse = (status: number, message: string) =>
  NextResponse.json({ ok: false, error: message }, { status });

interface LeaderboardRow {
  user_id: string;
  total_ms: number | string | null;
  books_count: number | string | null;
  user_code: string | null;
  rank: number | string | null;
}

interface UserRankRow {
  user_id: string;
  total_ms: number | string | null;
  books_count: number | string | null;
  rank: number | string | null;
}

// `bigint` columns (duration_ms SUM, COUNT, RANK) come back from PostgREST as
// JSON strings, not numbers — coerce defensively so the wire shape is numeric.
const toNumber = (value: number | string | null): number => {
  if (value === null) return 0;
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : 0;
};

export async function GET(req: NextRequest) {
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

  const { searchParams } = new URL(req.url);
  const period = parsePeriod(searchParams.get('period'));
  const limit = clampLimit(searchParams.get('limit'));
  const since = periodSince(period);
  const sinceIso = since ? since.toISOString() : null;

  const supabase = getSupabaseAdmin();

  const [boardResult, selfResult] = await Promise.all([
    supabase.rpc('reading_leaderboard', { p_since: sinceIso, p_limit: limit }),
    supabase.rpc('reading_user_rank', { p_user_id: identity.userNo, p_since: sinceIso }),
  ]);

  if (boardResult.error) {
    console.error('[reading-leaderboard] board query failed', {
      period,
      error: boardResult.error,
    });
    return errorResponse(500, boardResult.error.message || 'Unknown error');
  }
  if (selfResult.error) {
    console.error('[reading-leaderboard] self query failed', {
      userNo: identity.userNo,
      error: selfResult.error,
    });
    return errorResponse(500, selfResult.error.message || 'Unknown error');
  }

  const entries: LeaderboardEntry[] = ((boardResult.data ?? []) as LeaderboardRow[]).map((row) => ({
    rank: toNumber(row.rank),
    userId: row.user_id,
    // 全站实名: prefer the registry display name; fall back to a masked userId
    // when a user has read but never self-reported to user_registry.
    name: row.user_code && row.user_code.trim() ? row.user_code : maskUserId(row.user_id),
    totalMs: toNumber(row.total_ms),
    booksCount: toNumber(row.books_count),
  }));

  const selfRows = (selfResult.data ?? []) as UserRankRow[];
  const selfRow = selfRows[0];
  const self: LeaderboardSelf | null = selfRow
    ? {
        rank: toNumber(selfRow.rank),
        totalMs: toNumber(selfRow.total_ms),
        booksCount: toNumber(selfRow.books_count),
      }
    : null;

  const payload: LeaderboardResponse = { period, entries, self };
  const response = NextResponse.json(payload, { status: 200 });
  response.headers.set('Cache-Control', 'no-store');
  return response;
}

const handler = async (req: NextApiRequest, res: NextApiResponse) => {
  if (!req.url) {
    return res.status(400).json({ error: 'Invalid request URL' });
  }

  const protocol = process.env['PROTOCOL'] || 'http';
  const host = process.env['HOST'] || 'localhost:3000';
  const url = new URL(req.url, `${protocol}://${host}`);

  await runMiddleware(req, res, corsAllMethods);

  if (req.method !== 'GET') {
    res.setHeader('Allow', ['GET']);
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  try {
    const nextReq = new NextRequest(url.toString(), {
      headers: new Headers(req.headers as Record<string, string>),
      method: 'GET',
    });
    const response = await GET(nextReq);

    res.status(response.status);
    response.headers.forEach((value, key) => {
      res.setHeader(key, value);
    });
    const arrayBuffer = await response.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);
    res.send(buffer);
  } catch (error) {
    console.error('Error processing /api/reading-leaderboard request:', error);
    res.status(500).json({ ok: false, error: 'Internal Server Error' });
  }
};

export default handler;
