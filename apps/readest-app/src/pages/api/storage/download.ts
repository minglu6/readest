import { createHmac } from 'node:crypto';
import type { NextApiRequest, NextApiResponse } from 'next';
import { corsAllMethods, runMiddleware } from '@/utils/cors';
import { getDownloadSignedUrl } from '@/utils/object';
import { validateUserAndToken } from '@/utils/access';
import { buildUserContext, getSupabaseAdmin, type UserContext } from '@/utils/supabaseAdmin';

// Plan B P6: sentinel marker used to indicate "this fileKey's bytes live on the
// admin MinIO instance and must be proxied via the admin /api/admin/binary
// endpoint" — see processFileKeys' step 3 fallback. The format is
// `__admin_stream__:<hash>:<ext>` so a single string passes through the
// existing `Record<string, string | undefined>` return shape unchanged.
const ADMIN_STREAM_SENTINEL_PREFIX = '__admin_stream__:';

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  await runMiddleware(req, res, corsAllMethods);

  if (req.method !== 'GET' && req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const { user, token } = await validateUserAndToken(req.headers['authorization']);
    if (!user || !token) {
      return res.status(403).json({ error: 'Not authenticated' });
    }
    const ctx = buildUserContext({
      userCode: user.userCode,
      userNo: user.userNo,
      locale: user.locale,
      id: user.id,
    });

    if (req.method === 'GET') {
      let { fileKey } = req.query;
      // Also parse fileKey directly from raw URL to handle special characters like & in filenames.
      // because frameworks may incorrectly split parameters when the fileKey value contains
      // encoded & (%26), treating it as a parameter separator.
      if (req.url?.includes('fileKey=') && req.url?.includes('&')) {
        const fileKeyFromUrl = req.url
          .substring(req.url.indexOf('fileKey=') + 8)
          .replace(/\+/g, '%20')
          .replace(/&/g, '%26')
          .replace(/=$/, '');
        fileKey = decodeURIComponent(fileKeyFromUrl);
      }
      if (!fileKey || typeof fileKey !== 'string') {
        return res.status(400).json({ error: 'Missing or invalid fileKey' });
      }

      const downloadUrlsMap = await processFileKeys([fileKey], ctx);
      const downloadUrl = downloadUrlsMap[fileKey];

      if (!downloadUrl) {
        return res.status(404).json({ error: 'File not found' });
      }

      // P6 sentinel — return a self-referencing URL that points at the
      // dedicated admin-stream endpoint. We cannot stream binary directly from
      // this handler because the client expects JSON `{ downloadUrl }`. The
      // returned URL carries an HMAC-signed token (5 min TTL, keyed on
      // userNo+hash) so the stream endpoint authorises the request without
      // needing a Bearer header — `webDownload` does not forward one.
      if (downloadUrl.startsWith(ADMIN_STREAM_SENTINEL_PREFIX)) {
        const hash = parseSentinelHash(downloadUrl);
        if (!hash) {
          return res.status(500).json({ error: 'Invalid admin stream sentinel' });
        }
        const signed = signAdminStreamToken(ctx.userNo, hash);
        if (!signed) {
          return res.status(500).json({ error: 'CRON_SECRET not configured' });
        }
        const origin = resolveSelfOrigin(req);
        const streamUrl = `${origin}/api/storage/admin-stream?fileKey=${encodeURIComponent(fileKey)}&t=${signed}`;
        return res.status(200).json({ downloadUrl: streamUrl });
      }

      return res.status(200).json({ downloadUrl });
    }

    if (req.method === 'POST') {
      const { fileKeys } = req.body;

      if (!fileKeys || !Array.isArray(fileKeys)) {
        return res.status(400).json({ error: 'Missing or invalid fileKeys array' });
      }

      if (fileKeys.length === 0) {
        return res.status(400).json({ error: 'fileKeys array cannot be empty' });
      }

      if (!fileKeys.every((key) => typeof key === 'string')) {
        return res.status(400).json({ error: 'All fileKeys must be strings' });
      }

      const downloadUrls = await processFileKeys(fileKeys, ctx);

      // P6 — rewrite admin-source sentinels into self-referencing URLs that
      // point at the dedicated `/api/storage/admin-stream` proxy endpoint. The
      // bulk POST contract stays `{ [fileKey]: string }`. Same HMAC-signed
      // token as the single-GET path.
      const origin = resolveSelfOrigin(req);
      for (const [k, v] of Object.entries(downloadUrls)) {
        if (typeof v === 'string' && v.startsWith(ADMIN_STREAM_SENTINEL_PREFIX)) {
          const hash = parseSentinelHash(v);
          if (!hash) continue;
          const signed = signAdminStreamToken(ctx.userNo, hash);
          if (!signed) continue;
          downloadUrls[k] =
            `${origin}/api/storage/admin-stream?fileKey=${encodeURIComponent(k)}&t=${signed}`;
        }
      }

      return res.status(200).json({ downloadUrls });
    }
  } catch (error) {
    console.error(error);
    return res.status(500).json({ error: 'Something went wrong' });
  }
}

function parseSentinelHash(sentinel: string): string | null {
  const rest = sentinel.slice(ADMIN_STREAM_SENTINEL_PREFIX.length);
  const parts = rest.split(':');
  if (!parts[0]) return null;
  return parts[0];
}

function resolveSelfOrigin(req: NextApiRequest): string {
  const proto = (req.headers['x-forwarded-proto'] as string | undefined) ?? 'http';
  const host = req.headers['host'] ?? 'localhost';
  return `${proto}://${host}`;
}

// P6: HMAC-sign a short-lived (5 min) bearer token over `(userNo, hash, exp)`
// using `CRON_SECRET`. Used to authorise admin-stream requests without relying
// on the client to forward a Bearer header (it doesn't). Returns null when env
// is missing so the caller can short-circuit gracefully.
const ADMIN_STREAM_TOKEN_TTL_MS = 5 * 60 * 1000;

export function signAdminStreamToken(userNo: string, hash: string): string | null {
  const secret = process.env['CRON_SECRET'];
  if (!secret) return null;
  const exp = Date.now() + ADMIN_STREAM_TOKEN_TTL_MS;
  const payload = `${userNo}:${hash}:${exp}`;
  const sig = createHmac('sha256', secret).update(payload).digest('hex');
  return `${exp}.${sig}`;
}

export function verifyAdminStreamToken(userNo: string, hash: string, token: string): boolean {
  const secret = process.env['CRON_SECRET'];
  if (!secret) return false;
  const [expStr, sig] = token.split('.');
  if (!expStr || !sig) return false;
  const exp = Number.parseInt(expStr, 10);
  if (!Number.isFinite(exp) || Date.now() > exp) return false;
  const payload = `${userNo}:${hash}:${exp}`;
  const expected = createHmac('sha256', secret).update(payload).digest('hex');
  // constant-time compare via length-bounded fold
  if (sig.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < sig.length; i++) diff |= sig.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
}

async function processFileKeys(
  fileKeys: string[],
  ctx: UserContext,
): Promise<Record<string, string | undefined>> {
  const supabase = getSupabaseAdmin();
  const userId = ctx.userNo;

  // scopeToUser triggers tsgo TS2589 (excessively deep type instantiation) on this
  // chained PostgREST builder shape; inline the equivalent .eq('user_id', ctx.userNo).
  // CI grep on ".eq('user_id'" covers this site for the user-isolation invariant.
  const { data: fileRecords, error: fileError } = await supabase
    .from('files')
    .select('user_id, file_key, book_hash')
    .eq('user_id', ctx.userNo)
    .in('file_key', fileKeys)
    .is('deleted_at', null);

  if (fileError) {
    console.error('Error querying files:', fileError);
    return Object.fromEntries(fileKeys.map((key) => [key, undefined]));
  }

  const fileRecordMap = new Map((fileRecords || []).map((record) => [record.file_key, record]));

  const missingFileKeys = fileKeys.filter((key) => !fileRecordMap.has(key));

  if (missingFileKeys.length > 0) {
    const fallbackCandidates = missingFileKeys
      .filter((key) => key.includes('Readest/Book'))
      .map((key) => {
        const parts = key.split('/');
        if (parts.length === 5) {
          const bookHash = parts[3]!;
          const filename = parts[4]!;
          const fileExtension = filename.split('.').pop() || '';
          return { originalKey: key, bookHash, fileExtension };
        }
        return null;
      })
      .filter(Boolean) as Array<{ originalKey: string; bookHash: string; fileExtension: string }>;

    if (fallbackCandidates.length > 0) {
      const bookHashes = [...new Set(fallbackCandidates.map((c) => c.bookHash))];

      // scopeToUser triggers tsgo TS2589 on this chained PostgREST builder shape;
      // inline the equivalent .eq('user_id', ctx.userNo). CI grep on ".eq('user_id'"
      // covers this site for the user-isolation invariant.
      const { data: fallbackRecords, error: fallbackError } = await supabase
        .from('files')
        .select('user_id, file_key, book_hash')
        .eq('user_id', ctx.userNo)
        .in('book_hash', bookHashes)
        .is('deleted_at', null);

      if (!fallbackError && fallbackRecords) {
        for (const candidate of fallbackCandidates) {
          const matchedFile = fallbackRecords.find(
            (f) =>
              f.book_hash === candidate.bookHash &&
              f.file_key.endsWith(`.${candidate.fileExtension}`),
          );
          if (matchedFile) {
            fileRecordMap.set(candidate.originalKey, matchedFile);
          }
        }
      }
    }
  }

  // Plan B P6 step 3 — admin-sync source fallback. For any fileKey that is
  // still missing AND looks like the canonical `<userId>/Readest/Books/<hash>/<filename>`
  // shape, probe the admin binary endpoint. If admin has the binary AND the
  // user actually owns the book in Supabase (`books` row alive), insert a
  // synthetic sentinel record so step 4 below returns it as a stream marker.
  //
  // Failures (missing env, admin offline, no books row, admin 404) are
  // silently skipped so the legacy 404 behaviour is preserved exactly.
  await applyAdminSourceFallback(fileRecordMap, fileKeys, userId, supabase);

  const results = await Promise.allSettled(
    fileKeys.map(async (fileKey) => {
      const fileRecord = fileRecordMap.get(fileKey);

      if (!fileRecord) {
        return { fileKey, downloadUrl: undefined };
      }

      if (fileRecord.user_id !== userId) {
        return { fileKey, downloadUrl: undefined };
      }

      // P6 — admin-source sentinel passes through unchanged. The single-GET
      // handler detects the prefix and proxies the bytes; the bulk POST
      // handler rewrites it to a self-referencing user-app URL.
      if (fileRecord.file_key.startsWith(ADMIN_STREAM_SENTINEL_PREFIX)) {
        return { fileKey, downloadUrl: fileRecord.file_key };
      }

      try {
        const downloadUrl = await getDownloadSignedUrl(fileRecord.file_key, 1800);
        return { fileKey, downloadUrl };
      } catch (error) {
        console.error('Error creating signed URL for %s:', fileKey, error);
        return { fileKey, downloadUrl: undefined };
      }
    }),
  );

  const downloadUrls: Record<string, string | undefined> = {};

  results.forEach((result, index) => {
    const fileKey = fileKeys[index]!;
    if (result.status === 'fulfilled') {
      downloadUrls[fileKey] = result.value.downloadUrl;
    } else {
      downloadUrls[fileKey] = undefined;
    }
  });

  return downloadUrls;
}

interface AdminFallbackFileRecord {
  user_id: string;
  file_key: string;
  book_hash: string;
}

async function applyAdminSourceFallback(
  fileRecordMap: Map<
    string,
    AdminFallbackFileRecord | { user_id: string; file_key: string; book_hash: string | null }
  >,
  fileKeys: string[],
  userId: string,
  supabase: ReturnType<typeof getSupabaseAdmin>,
): Promise<void> {
  const adminBase = process.env['ADMIN_API_BASE_URL'];
  const cronSecret = process.env['CRON_SECRET'];
  if (!adminBase || !cronSecret) return;

  const stillMissing = fileKeys.filter((k) => !fileRecordMap.has(k));
  if (stillMissing.length === 0) return;

  for (const key of stillMissing) {
    const parts = key.split('/');
    if (parts.length !== 5 || parts[1] !== 'Readest' || parts[2] !== 'Books') continue;
    const hash = parts[3]!;
    const filename = parts[4]!;
    const ext = filename.split('.').pop() || '';
    if (!hash) continue;

    // B4a: never resolve a cover request (`<hash>/cover.png`) through the admin
    // RAW-binary fallback. The admin binary defaults to kind=raw (the whole book
    // file); streaming that into the local cover file produces a large non-image
    // blob that masquerades as a real cover and hides the platform cover_url.
    // Covers for admin-synced books are served by the dedicated
    // `/api/storage/cover` proxy instead, so just leave this key 404.
    if (filename === 'cover.png') continue;

    // Permission gate — user must own a non-deleted books row pointing at
    // this hash. Without this gate admin's binary would be reachable to
    // anyone who knows the hash, bypassing the per-user fan-out from P2.
    //
    // scopeToUser triggers tsgo TS2589 on this chained PostgREST builder shape;
    // inline the equivalent .eq('user_id', userId). CI grep on ".eq('user_id'"
    // covers this site for the user-isolation invariant.
    const { data: bookRow, error: bookError } = await supabase
      .from('books')
      .select('user_id, book_hash')
      .eq('user_id', userId)
      .eq('book_hash', hash)
      .is('deleted_at', null)
      .maybeSingle();
    if (bookError || !bookRow) continue;

    try {
      const probe = await fetch(`${adminBase}/api/admin/binary?hash=${encodeURIComponent(hash)}`, {
        method: 'HEAD',
        headers: { Authorization: `Bearer ${cronSecret}` },
      });
      if (probe.ok) {
        fileRecordMap.set(key, {
          user_id: userId,
          file_key: `${ADMIN_STREAM_SENTINEL_PREFIX}${hash}:${ext}`,
          book_hash: hash,
        });
      }
    } catch (err) {
      // Network error / DNS / unreachable — silently skip; legacy 404 behavior
      // for this key.
      console.warn('admin binary probe failed for hash %s', hash, err);
    }
  }
}
