import type { NextApiRequest, NextApiResponse } from 'next';
import { NextRequest, NextResponse } from 'next/server';
import { verifySsoAccessToken } from '@/utils/access';
import { getSupabaseAdmin } from '@/utils/supabaseAdmin';
import { runMiddleware, corsAllMethods } from '@/utils/cors';

/**
 * Followed-collections endpoint (task `06-04-user-booklists`, slice 1).
 *
 *   GET /api/user/collection-follows
 *     - 401 when bearer token missing / invalid
 *     - 200 with { follows: string[] } — the collection names the
 *       authenticated user follows.
 *     - 500 on supabase failure.
 *
 *   POST /api/user/collection-follows  { collection_name }
 *     - 401 / 400 (empty name) as above
 *     - 200 on success; idempotent upsert into `user_collection_follows`
 *       keyed on (user_id, collection_name).
 *     - 500 on supabase failure.
 *
 *   DELETE /api/user/collection-follows  { collection_name }
 *     - 401 / 400 / 500 as above
 *     - 200 on success; removes the follow edge (no-op when absent).
 *
 * Auth + data-ownership follow this fork's existing pattern (see
 * `/api/reading-sessions`, `/api/user/registry`): `verifySsoAccessToken`
 * resolves the SSO identity (dev short-circuits the fixed `mock-dev-token`),
 * then a service-role client reads/writes rows scoped to
 * `user_id = identity.userNo`. This fork does NOT use Supabase RLS.
 *
 * A follow is just a collection NAME pointer; the discovery rail still derives
 * its books from the user's own synced library, so a follow can never surface a
 * book the user wasn't already granted.
 */

const errorResponse = (status: number, message: string) =>
  NextResponse.json({ ok: false, error: message }, { status });

const jsonResponse = (body: unknown, status: number) => {
  const response = NextResponse.json(body, { status });
  response.headers.set('Cache-Control', 'no-store');
  return response;
};

interface CollectionFollowBody {
  collection_name?: unknown;
}

const authenticate = async (req: NextRequest) => {
  const authHeader = req.headers.get('authorization');
  if (!authHeader) return null;
  const token = authHeader.replace('Bearer ', '');
  if (!token) return null;
  return verifySsoAccessToken(token);
};

const parseCollectionName = async (req: NextRequest): Promise<string | null> => {
  let body: CollectionFollowBody;
  try {
    body = (await req.json()) as CollectionFollowBody;
  } catch {
    return null;
  }
  const name = typeof body.collection_name === 'string' ? body.collection_name.trim() : '';
  return name || null;
};

export async function GET(req: NextRequest) {
  const identity = await authenticate(req);
  if (!identity) {
    return errorResponse(401, 'Not authenticated');
  }

  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from('user_collection_follows')
    .select('collection_name')
    .eq('user_id', identity.userNo);

  if (error) {
    console.error('[collection-follows] list failed', { userNo: identity.userNo, error });
    return errorResponse(500, error.message || 'Unknown error');
  }

  const follows = ((data ?? []) as { collection_name: string }[])
    .map((row) => row.collection_name)
    .filter((name): name is string => typeof name === 'string' && name.length > 0);

  return jsonResponse({ follows }, 200);
}

export async function POST(req: NextRequest) {
  const identity = await authenticate(req);
  if (!identity) {
    return errorResponse(401, 'Not authenticated');
  }

  const collectionName = await parseCollectionName(req);
  if (!collectionName) {
    return errorResponse(400, 'collection_name is required');
  }

  const supabase = getSupabaseAdmin();
  const { error } = await supabase.from('user_collection_follows').upsert(
    {
      user_id: identity.userNo,
      collection_name: collectionName,
    },
    { onConflict: 'user_id,collection_name' },
  );

  if (error) {
    console.error('[collection-follows] follow failed', { userNo: identity.userNo, error });
    return errorResponse(500, error.message || 'Unknown error');
  }

  return jsonResponse({ ok: true, collectionName }, 200);
}

export async function DELETE(req: NextRequest) {
  const identity = await authenticate(req);
  if (!identity) {
    return errorResponse(401, 'Not authenticated');
  }

  const collectionName = await parseCollectionName(req);
  if (!collectionName) {
    return errorResponse(400, 'collection_name is required');
  }

  const supabase = getSupabaseAdmin();
  const { error } = await supabase
    .from('user_collection_follows')
    .delete()
    .eq('user_id', identity.userNo)
    .eq('collection_name', collectionName);

  if (error) {
    console.error('[collection-follows] unfollow failed', { userNo: identity.userNo, error });
    return errorResponse(500, error.message || 'Unknown error');
  }

  return jsonResponse({ ok: true, collectionName }, 200);
}

const ROUTE_HANDLERS: Record<string, (req: NextRequest) => Promise<NextResponse>> = {
  GET,
  POST,
  DELETE,
};

const handler = async (req: NextApiRequest, res: NextApiResponse) => {
  if (!req.url) {
    return res.status(400).json({ error: 'Invalid request URL' });
  }

  const protocol = process.env['PROTOCOL'] || 'http';
  const host = process.env['HOST'] || 'localhost:3000';
  const url = new URL(req.url, `${protocol}://${host}`);

  await runMiddleware(req, res, corsAllMethods);

  const method = req.method ?? 'GET';
  const route = ROUTE_HANDLERS[method];
  if (!route) {
    res.setHeader('Allow', Object.keys(ROUTE_HANDLERS));
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  try {
    const nextReq = new NextRequest(url.toString(), {
      headers: new Headers(req.headers as Record<string, string>),
      method,
      // GET/HEAD must not carry a body; POST/DELETE forward the parsed JSON body.
      body: method === 'GET' ? undefined : JSON.stringify(req.body ?? {}),
    });
    const response = await route(nextReq);

    res.status(response.status);
    response.headers.forEach((value, key) => {
      res.setHeader(key, value);
    });
    const arrayBuffer = await response.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);
    res.send(buffer);
  } catch (error) {
    console.error('Error processing /api/user/collection-follows request:', error);
    res.status(500).json({ ok: false, error: 'Internal Server Error' });
  }
};

export default handler;
