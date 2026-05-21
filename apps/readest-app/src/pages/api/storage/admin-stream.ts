import { Buffer } from 'node:buffer';
import type { NextApiRequest, NextApiResponse } from 'next';
import { corsAllMethods, runMiddleware } from '@/utils/cors';
import { getSupabaseAdmin } from '@/utils/supabaseAdmin';
import { verifyAdminStreamToken } from './download';

// P6: streaming proxy for admin-sourced binaries. The download.ts handler
// (single GET + bulk POST) returns a `${origin}/api/storage/admin-stream?...`
// URL for any fileKey resolved through the admin-source fallback. The client
// then fetches that URL directly, getting raw binary back instead of a JSON
// envelope.
//
// 9 MB+ books exceed the default 4 MB Pages API response cap; disable the cap
// for this proxy path only.
export const config = {
  api: {
    responseLimit: false,
  },
};

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  await runMiddleware(req, res, corsAllMethods);

  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    // P6: this endpoint is reached via an HMAC-signed URL minted by
    // /api/storage/download. `webDownload` (the client helper) does not
    // forward a Bearer header for binary downloads, so we authorise via the
    // signed `t=` query token instead. The token binds `(userNo, hash, exp)`
    // and is keyed on CRON_SECRET, so any tampering or expiry invalidates it.
    const fileKey = readFileKey(req);
    if (!fileKey) {
      return res.status(400).json({ error: 'Missing or invalid fileKey' });
    }

    const parts = fileKey.split('/');
    if (parts.length !== 5 || parts[1] !== 'Readest' || parts[2] !== 'Books') {
      return res.status(400).json({ error: 'Invalid fileKey shape' });
    }
    const userNo = parts[0]!;
    const hash = parts[3]!;
    if (!userNo || !hash) {
      return res.status(400).json({ error: 'Missing userNo/hash segment' });
    }

    const t = req.query['t'];
    if (typeof t !== 'string' || !verifyAdminStreamToken(userNo, hash, t)) {
      return res.status(403).json({ error: 'Invalid or expired token' });
    }

    // Permission gate — user must have an alive supabase books row for this hash.
    const supabase = getSupabaseAdmin();
    const { data: bookRow, error: bookErr } = await supabase
      .from('books')
      .select('user_id, book_hash')
      .eq('user_id', userNo)
      .eq('book_hash', hash)
      .is('deleted_at', null)
      .maybeSingle();
    if (bookErr) {
      console.error('admin-stream books lookup failed', bookErr);
      return res.status(500).json({ error: 'Database error' });
    }
    if (!bookRow) {
      return res.status(404).json({ error: 'File not found' });
    }

    const adminBase = process.env['ADMIN_API_BASE_URL'];
    const cronSecret = process.env['CRON_SECRET'];
    if (!adminBase || !cronSecret) {
      return res.status(502).json({ error: 'Admin source not configured' });
    }

    let upstream: Response;
    try {
      upstream = await fetch(`${adminBase}/api/admin/binary?hash=${encodeURIComponent(hash)}`, {
        headers: { Authorization: `Bearer ${cronSecret}` },
      });
    } catch (err) {
      console.error('admin-stream fetch failed', err);
      return res.status(502).json({ error: 'Failed to fetch admin binary' });
    }

    if (!upstream.ok || !upstream.body) {
      const status = upstream.status === 404 ? 404 : 502;
      return res.status(status).json({ error: 'Failed to fetch admin binary' });
    }

    res.setHeader(
      'Content-Type',
      upstream.headers.get('content-type') ?? 'application/octet-stream',
    );
    const len = upstream.headers.get('content-length');
    if (len) res.setHeader('Content-Length', len);
    const disp = upstream.headers.get('content-disposition');
    if (disp) res.setHeader('Content-Disposition', disp);
    res.status(200);

    try {
      const reader = upstream.body.getReader();
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) res.write(Buffer.from(value));
      }
      res.end();
    } catch (err) {
      console.error('admin-stream pipe failed', err);
      try {
        res.end();
      } catch {
        // already closed
      }
    }
  } catch (error) {
    console.error('admin-stream handler error', error);
    if (!res.headersSent) {
      res.status(500).json({ error: 'Something went wrong' });
    }
  }
}

function readFileKey(req: NextApiRequest): string | null {
  let { fileKey } = req.query;
  if (req.url?.includes('fileKey=') && req.url?.includes('&')) {
    const fromUrl = req.url
      .substring(req.url.indexOf('fileKey=') + 8)
      .replace(/\+/g, '%20')
      .replace(/&/g, '%26')
      .replace(/=$/, '');
    // strip trailing &t=... if present (it's the next query param, not part of fileKey)
    const cut = fromUrl.indexOf('%26t=');
    const justFileKey = cut >= 0 ? fromUrl.substring(0, cut) : fromUrl.split('&t=')[0]!;
    fileKey = decodeURIComponent(justFileKey);
  }
  return typeof fileKey === 'string' && fileKey.length > 0 ? fileKey : null;
}
