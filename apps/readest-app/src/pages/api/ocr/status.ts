import type { NextApiRequest, NextApiResponse } from 'next';
import { corsAllMethods, runMiddleware } from '@/utils/cors';
import { validateUserAndToken } from '@/utils/access';
import { buildUserContext, getSupabaseAdmin } from '@/utils/supabaseAdmin';

/**
 * task 06-15-pdf-ocr-searchable (PR2c): read-only status probe for the
 * client-side OCR placeholder polling hook (`useOcrJobsPolling`).
 *
 * `ocr_jobs` is service-role-only (SSO leaves no anon/authenticated JWT in
 * flight, so the anon client would be denied by RLS). The browser therefore
 * never touches the table directly — it POSTs the hashes of its local
 * "processing" placeholders here and we read with the service-role client.
 *
 * Ownership is enforced in code: service-role bypasses RLS, so we ALWAYS scope
 * the query to `user_id = ctx.userNo` and never trust a client-supplied
 * user id (mirrors the inline per-user filter in storage/upload.ts).
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  await runMiddleware(req, res, corsAllMethods);

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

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

  const { bookHashes } = req.body ?? {};
  if (!Array.isArray(bookHashes)) {
    return res.status(400).json({ error: 'bookHashes must be an array' });
  }
  // Defensive bound + shape: only non-empty strings, de-duplicated, capped so a
  // malicious/buggy client cannot ask for an unbounded `.in(...)` list.
  const hashes = Array.from(
    new Set(bookHashes.filter((h: unknown): h is string => typeof h === 'string' && h.length > 0)),
  ).slice(0, 200);

  if (hashes.length === 0) {
    return res.status(200).json({ jobs: [] });
  }

  try {
    const supabase = getSupabaseAdmin();
    // Inline per-user filter — ownership enforced here because service-role
    // bypasses RLS. `book_hash` is the original scanned file's hash (the same
    // key the client enqueued in storage/upload.ts).
    const { data, error } = await supabase
      .from('ocr_jobs')
      .select('book_hash, status, result_key, has_toc, updated_at')
      .eq('user_id', ctx.userNo)
      .in('book_hash', hashes);

    if (error) {
      console.error('Failed to read ocr_jobs:', error.message);
      return res.status(500).json({ error: error.message });
    }

    // If a hash has multiple rows (e.g. a manual retry created a newer job),
    // keep the most recently updated one so the client acts on the latest state.
    const latestByHash = new Map<
      string,
      {
        book_hash: string;
        status: string;
        result_key: string | null;
        has_toc: boolean | null;
        updated_at: string | null;
      }
    >();
    for (const row of data ?? []) {
      const existing = latestByHash.get(row.book_hash);
      if (!existing || (row.updated_at ?? '') >= (existing.updated_at ?? '')) {
        latestByHash.set(row.book_hash, row);
      }
    }

    const jobs = Array.from(latestByHash.values()).map((row) => ({
      bookHash: row.book_hash,
      status: row.status,
      resultKey: row.result_key,
      hasToc: row.has_toc,
    }));

    return res.status(200).json({ jobs });
  } catch (error) {
    console.error('OCR status lookup failed:', error);
    return res.status(500).json({ error: 'Something went wrong' });
  }
}
