import { Buffer } from 'node:buffer';
import type { NextApiRequest, NextApiResponse } from 'next';
import { corsAllMethods, runMiddleware } from '@/utils/cors';

// B4a: cover-image proxy for admin-synced books. The A3 sync worker writes a
// `books.cover_url` of the shape `/api/storage/cover?hash=<hash>` onto each
// fanned-out Supabase row; the user-app's BookCover renders that path directly.
//
// This endpoint forwards the request to the admin binary endpoint
// (`${ADMIN_API_BASE_URL}/api/admin/binary?hash=<hash>&kind=cover`) using the
// shared `CRON_SECRET` and pipes the image bytes + Content-Type straight back.
//
// Auth model — intentionally NO user session is required (cf. /api/storage/
// admin-stream, which gates the *raw book file* behind an HMAC token + a
// Supabase books-row ownership check). Rationale:
//   - The user-app renders covers via next/image with `images.unoptimized`
//     (see next.config.mjs), so the browser fetches this URL as a plain <img>
//     without forwarding the mock/SSO Bearer header. A session-gated route
//     would simply fail to render. Cover thumbnails are low-sensitivity and the
//     opaque book hash already acts as a capability — only books a user has in
//     their synced library carry a cover_url pointing here.
//
// Failures (missing env, admin offline, admin 404) are mapped to plain status
// codes so BookCover's onError fallback renders the title/author placeholder.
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

  const hash = readHash(req);
  if (!hash) {
    return res.status(400).json({ error: 'Missing or invalid hash' });
  }

  const adminBase = process.env['ADMIN_API_BASE_URL'];
  const cronSecret = process.env['CRON_SECRET'];
  if (!adminBase || !cronSecret) {
    return res.status(502).json({ error: 'Admin source not configured' });
  }

  let upstream: Response;
  try {
    upstream = await fetch(
      `${adminBase}/api/admin/binary?hash=${encodeURIComponent(hash)}&kind=cover`,
      {
        headers: { Authorization: `Bearer ${cronSecret}` },
      },
    );
  } catch (err) {
    console.error('cover proxy fetch failed', err);
    return res.status(502).json({ error: 'Failed to fetch admin cover' });
  }

  if (!upstream.ok || !upstream.body) {
    // 404 (no cover for this hash) passes through unchanged; everything else is
    // an upstream failure.
    const status = upstream.status === 404 ? 404 : 502;
    return res.status(status).json({ error: 'Cover not found' });
  }

  res.setHeader('Content-Type', upstream.headers.get('content-type') ?? 'image/jpeg');
  const len = upstream.headers.get('content-length');
  if (len) res.setHeader('Content-Length', len);
  // Cover bytes are content-addressed by hash, so they're safe to cache hard.
  res.setHeader('Cache-Control', 'public, max-age=86400, immutable');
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
    console.error('cover proxy pipe failed', err);
    try {
      res.end();
    } catch {
      // already closed
    }
  }
}

function readHash(req: NextApiRequest): string | null {
  const { hash } = req.query;
  if (typeof hash === 'string' && /^[a-f0-9]{8,128}$/i.test(hash)) {
    return hash;
  }
  return null;
}
