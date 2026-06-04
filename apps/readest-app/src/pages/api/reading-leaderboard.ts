import type { NextApiRequest, NextApiResponse } from 'next';
import { NextRequest, NextResponse } from 'next/server';
import { verifySsoAccessToken } from '@/utils/access';
import { getSupabaseAdmin } from '@/utils/supabaseAdmin';
import { runMiddleware, corsAllMethods } from '@/utils/cors';
import {
  clampLimit,
  maskUserId,
  parsePeriod,
  parseScope,
  periodSince,
  WEEK_WINDOW_MS,
  type LeaderboardEntry,
  type LeaderboardResponse,
  type LeaderboardScope,
  type LeaderboardSelf,
  type SelfCompare,
} from '@/libs/leaderboard';

/**
 * Reading-time leaderboard endpoint (Epic C3 of task `06-02-platform-uplift`;
 * extended for the P0 enterprise-intranet mitigation, migration 0005).
 *
 *   GET /api/reading-leaderboard?period=week|all[&scope=all|dept][&department=X][&limit=N]
 *     - 401 when bearer token missing / invalid
 *     - 200 with { period, scope, department, availableDepartments, entries[],
 *       self, selfCompare } on success
 *     - 500 on supabase failure
 *
 * Decision: 全站实名 (full-roster, real-name) leaderboard, weekly + all-time,
 * and every viewer can always see their own rank — even outside the Top-N.
 * There is NO opt-out / anonymous mode (decision 2026-06-04); the P0 mitigation
 * is server-side only — per-department relative board + daily-capped anti-grind
 * aggregation (migration 0005) + a personal this-week/last-week compare.
 *
 * Auth + data model follow this fork's existing pattern
 * (`/api/reading-sessions`, `/api/sync`): `verifySsoAccessToken` resolves the
 * SSO identity (dev short-circuits the fixed `mock-dev-token`), then a
 * service-role client runs the aggregation. This fork does NOT use RLS — the
 * board is intentionally cross-user (public roster), so there's no per-user
 * scoping on the list query; only `self` is filtered to `identity.userNo`.
 *
 * Aggregation lives in Postgres RPCs (migrations 0004/0005), all using a
 * daily-capped sum (cap each user's per-day ms before summing across the
 * window, to blunt TTS / idle-keepalive grinding):
 *   - `scope=all`:  `reading_leaderboard` (Top-N) + `reading_user_rank` (self).
 *   - `scope=dept`: `reading_leaderboard_dept` + `reading_user_rank_dept`,
 *     ranked WITHIN the viewer's department. The target department is the
 *     `department` query param (when the viewer belongs to it) else the
 *     viewer's first department; a viewer with no department gets empty
 *     entries + self=null + department=null.
 * `reading_user_weekly_compare` is ALWAYS called (this=now-7d, prev=now-14d) for
 * the personal-progress `selfCompare`. `period=week` passes a now-7d `p_since`
 * to the board RPC; `period=all` passes `null`.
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

interface WeeklyCompareRow {
  this_week_ms: number | string | null;
  prev_week_ms: number | string | null;
}

interface RegistryDeptRow {
  departments: string[] | null;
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
  const scope: LeaderboardScope = parseScope(searchParams.get('scope'));
  const requestedDepartment = searchParams.get('department');
  const limit = clampLimit(searchParams.get('limit'));
  const since = periodSince(period);
  const sinceIso = since ? since.toISOString() : null;

  // Personal this-week / last-week compare windows (always computed). this =
  // [now-7d, now); prev = [now-14d, now-7d). Boundaries are built in Node
  // (parallels periodSince) so the RPC stays deterministic.
  const now = Date.now();
  const thisSinceIso = new Date(now - WEEK_WINDOW_MS).toISOString();
  const prevSinceIso = new Date(now - 2 * WEEK_WINDOW_MS).toISOString();

  const supabase = getSupabaseAdmin();

  // For a department board, resolve the viewer's departments first so we know
  // (a) the available list for the client selector and (b) which department to
  // rank within. A viewer with no department can't have a meaningful dept board.
  let availableDepartments: string[] = [];
  let targetDepartment: string | null = null;
  if (scope === 'dept') {
    const registryResult = await supabase
      .from('user_registry')
      .select('departments')
      .eq('user_no', identity.userNo)
      .maybeSingle();
    if (registryResult.error) {
      console.error('[reading-leaderboard] registry lookup failed', {
        userNo: identity.userNo,
        error: registryResult.error,
      });
      return errorResponse(500, registryResult.error.message || 'Unknown error');
    }
    const registryRow = registryResult.data as RegistryDeptRow | null;
    availableDepartments = (registryRow?.departments ?? []).filter((d) => !!d && d.trim());
    // Honour the requested department only when the viewer actually belongs to
    // it (no peeking at other teams); otherwise default to their first one.
    if (requestedDepartment && availableDepartments.includes(requestedDepartment)) {
      targetDepartment = requestedDepartment;
    } else {
      targetDepartment = availableDepartments[0] ?? null;
    }
  }

  // Always fetch the weekly compare; the board/self RPCs depend on scope.
  const compareCall = supabase.rpc('reading_user_weekly_compare', {
    p_user_id: identity.userNo,
    p_this_since: thisSinceIso,
    p_prev_since: prevSinceIso,
  });

  const useDept = scope === 'dept' && targetDepartment !== null;
  const boardCall = useDept
    ? supabase.rpc('reading_leaderboard_dept', {
        p_department: targetDepartment,
        p_since: sinceIso,
        p_limit: limit,
      })
    : scope === 'dept'
      ? // dept scope but viewer has no department -> empty board, no RPC needed.
        Promise.resolve({ data: [] as LeaderboardRow[], error: null })
      : supabase.rpc('reading_leaderboard', { p_since: sinceIso, p_limit: limit });
  const selfCall = useDept
    ? supabase.rpc('reading_user_rank_dept', {
        p_user_id: identity.userNo,
        p_department: targetDepartment,
        p_since: sinceIso,
      })
    : scope === 'dept'
      ? Promise.resolve({ data: [] as UserRankRow[], error: null })
      : supabase.rpc('reading_user_rank', { p_user_id: identity.userNo, p_since: sinceIso });

  const [boardResult, selfResult, compareResult] = await Promise.all([
    boardCall,
    selfCall,
    compareCall,
  ]);

  if (boardResult.error) {
    console.error('[reading-leaderboard] board query failed', {
      period,
      scope,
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
  if (compareResult.error) {
    console.error('[reading-leaderboard] weekly compare failed', {
      userNo: identity.userNo,
      error: compareResult.error,
    });
    return errorResponse(500, compareResult.error.message || 'Unknown error');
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

  const compareRows = (compareResult.data ?? []) as WeeklyCompareRow[];
  const compareRow = compareRows[0];
  const selfCompare: SelfCompare = {
    thisWeekMs: toNumber(compareRow?.this_week_ms ?? 0),
    prevWeekMs: toNumber(compareRow?.prev_week_ms ?? 0),
  };

  const payload: LeaderboardResponse = {
    period,
    scope,
    department: useDept ? targetDepartment : null,
    availableDepartments,
    entries,
    self,
    selfCompare,
  };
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
