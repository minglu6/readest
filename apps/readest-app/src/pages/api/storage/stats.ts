import type { NextApiRequest, NextApiResponse } from 'next';
import { buildUserContext, getSupabaseAdmin } from '@/utils/supabaseAdmin';
import { corsAllMethods, runMiddleware } from '@/utils/cors';
import { validateUserAndToken } from '@/utils/access';

interface StorageStats {
  totalFiles: number;
  totalSize: number;
  usage: number;
  quota: number;
  usagePercentage: number;
  byBookHash: Array<{
    bookHash: string | null;
    fileCount: number;
    totalSize: number;
  }>;
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  await runMiddleware(req, res, corsAllMethods);

  if (req.method !== 'GET') {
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

    const supabase = getSupabaseAdmin();

    // Get total file count and size (paginated to avoid Supabase 1000 row limit)
    const PAGE_SIZE = 1000;
    let allFileStats: { file_size: number }[] = [];
    let offset = 0;
    let hasMore = true;

    while (hasMore) {
      const { data, error } = await supabase
        .from('files')
        .select('file_size')
        .eq('user_id', ctx.userNo)
        .is('deleted_at', null)
        .range(offset, offset + PAGE_SIZE - 1);

      if (error) {
        console.error('Error querying total stats:', error);
        return res.status(500).json({ error: 'Failed to retrieve storage statistics' });
      }

      if (data && data.length > 0) {
        allFileStats = allFileStats.concat(data);
        offset += PAGE_SIZE;
        hasMore = data.length === PAGE_SIZE;
      } else {
        hasMore = false;
      }
    }

    const totalFiles = allFileStats.length;
    const totalSize = allFileStats.reduce((sum, file) => sum + (file.file_size || 0), 0);

    // Get stats grouped by book_hash
    const { data: bookHashStats, error: bookHashError } = await supabase.rpc(
      'get_storage_by_book_hash',
      { p_user_id: ctx.userNo },
    );

    // Fallback if RPC function doesn't exist - manual aggregation
    let byBookHash: Array<{ bookHash: string | null; fileCount: number; totalSize: number }> = [];

    if (bookHashError) {
      console.warn('RPC function not available, using fallback aggregation:', bookHashError);

      let allFiles: { book_hash: string | null; file_size: number }[] = [];
      let fallbackOffset = 0;
      let fallbackHasMore = true;

      while (fallbackHasMore) {
        const { data, error: filesError } = await supabase
          .from('files')
          .select('book_hash, file_size')
          .eq('user_id', ctx.userNo)
          .is('deleted_at', null)
          .range(fallbackOffset, fallbackOffset + PAGE_SIZE - 1);

        if (filesError) break;

        if (data && data.length > 0) {
          allFiles = allFiles.concat(data);
          fallbackOffset += PAGE_SIZE;
          fallbackHasMore = data.length === PAGE_SIZE;
        } else {
          fallbackHasMore = false;
        }
      }

      if (allFiles.length > 0) {
        const grouped = new Map<string | null, { count: number; size: number }>();

        allFiles.forEach((file) => {
          const key = file.book_hash;
          const current = grouped.get(key) || { count: 0, size: 0 };
          grouped.set(key, {
            count: current.count + 1,
            size: current.size + file.file_size,
          });
        });

        byBookHash = Array.from(grouped.entries())
          .map(([bookHash, stats]) => ({
            bookHash,
            fileCount: stats.count,
            totalSize: stats.size,
          }))
          .sort((a, b) => b.totalSize - a.totalSize);
      }
    } else if (bookHashStats) {
      byBookHash = bookHashStats;
    }

    // Quota fields kept as zero placeholders so StorageManager.tsx's existing
    // shape is preserved; the SSO migration removed the Stripe/IAP plan-based
    // quota lookups. PR3 future-step is to drop the usage/quota UI altogether.
    const response: StorageStats = {
      totalFiles,
      totalSize,
      usage: totalSize,
      quota: 0,
      usagePercentage: 0,
      byBookHash,
    };

    return res.status(200).json(response);
  } catch (error) {
    console.error(error);
    return res.status(500).json({ error: 'Something went wrong' });
  }
}
