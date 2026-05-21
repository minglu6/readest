import type { NextApiRequest, NextApiResponse } from 'next';
import { NextRequest, NextResponse } from 'next/server';
import { verifySsoAccessToken } from '@/utils/access';
import { getSupabaseAdmin } from '@/utils/supabaseAdmin';
import { runMiddleware, corsAllMethods } from '@/utils/cors';

/**
 * Phase 1 of the sync-worker fan-out plan (task
 * `05-21-add-user-registry-table-and-self-report-endpoint`).
 *
 * The readest-app client POSTs here once per session, immediately before
 * `pullLibrary`, so the Supabase `user_registry` table accumulates the
 * "who is active + which departments do they belong to" data set the P2
 * worker needs to decide which users get fan-out copies of a newly
 * shareable book.
 *
 * Why does departments come from a mock here?
 *   The SungrowSSO `parseJwt` claims contain `{ userCode, userNo, locale }`
 *   only — no department mapping. In production we'll replace this
 *   constant with a lookup against the iSungrow contacts API. P1 keeps
 *   the seed inline so we can land the schema, endpoint, and auto-trigger
 *   without that integration on the critical path.
 *
 * Why upsert (not insert)?
 *   The trigger is fire-and-forget on every session start. Idempotency
 *   is required — multiple devices + token refreshes mean the same user
 *   can hit this dozens of times a day.
 *
 * Why use `getSupabaseAdmin` instead of writing to the admin Postgres?
 *   The original proposal sketched the registry living in admin Postgres,
 *   but readest-app has no admin DB connection and no CORS handshake for
 *   one. Supabase has the SERVICE_ROLE_KEY + URL already wired here. P2's
 *   worker reads both Supabase (user_registry) and admin Postgres
 *   (books), so the cross-DB cost moves entirely to the worker side.
 */

// DEMO ONLY — replaced by iSungrow contacts API in production.
// Source: apps/readest-admin/src/libs/mock-users.ts (kept in sync manually).
// Schema mirrors `MockUserDefinition.departments` from that file.
const MOCK_DEPT_LOOKUP: Record<string, string[]> = {
  'mock-admin': ['*'],
  'mock-alice': ['HR'],
  'mock-bob': ['ENG'],
};

const errorResponse = (status: number, message: string) =>
  NextResponse.json({ ok: false, error: message }, { status });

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

  const { userCode, userNo, locale } = identity;
  const departments = MOCK_DEPT_LOOKUP[userNo] ?? null;

  const supabase = getSupabaseAdmin();
  const { error } = await supabase.from('user_registry').upsert(
    {
      user_no: userNo,
      user_code: userCode,
      departments,
      locale,
      last_seen_at: new Date().toISOString(),
    },
    { onConflict: 'user_no' },
  );

  if (error) {
    console.error('[registry] upsert failed', { userNo, error });
    return errorResponse(500, error.message || 'Unknown error');
  }

  // P4 backfill trigger — fire-and-forget POST to the admin app so the
  // brand-new user's library materialises immediately instead of waiting
  // for the next admin cron tick. Silent skip when either env is missing
  // (P1 fail-open semantics: registry upsert must never be blocked by
  // worker-side config drift). Failures during the fetch are warned but
  // never propagated — the cron tick is the source-of-truth fallback.
  const adminBase = process.env['ADMIN_API_BASE_URL'];
  const cronSecret = process.env['CRON_SECRET'];
  if (adminBase && cronSecret) {
    void fetch(`${adminBase}/api/admin/sync-user-backfill`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cronSecret}`,
      },
      body: JSON.stringify({ userNo }),
    }).catch((err) => console.warn('[registry] backfill trigger failed', err));
  }

  console.log('[registry] upsert userNo=', userNo, 'departments=', departments);
  return NextResponse.json({ ok: true, userNo, departments }, { status: 200 });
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
    console.error('Error processing /api/user/registry request:', error);
    res.status(500).json({ ok: false, error: 'Internal Server Error' });
  }
};

export default handler;
