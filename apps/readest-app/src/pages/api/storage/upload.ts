import type { NextApiRequest, NextApiResponse } from 'next';
import { corsAllMethods, runMiddleware } from '@/utils/cors';
import { validateUserAndToken } from '@/utils/access';
import { buildUserContext, getSupabaseAdmin } from '@/utils/supabaseAdmin';
import { getDownloadSignedUrl, getUploadSignedUrl } from '@/utils/object';
import { READEST_PUBLIC_STORAGE_BASE_URL } from '@/services/constants';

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

  const {
    fileName,
    fileSize,
    bookHash,
    replicaKind,
    replicaId,
    temp = false,
    // Dormant in PR1: the client never sets this yet, so behavior is unchanged.
    // PR2 wires the scanned-PDF verdict here to enqueue an OCR job alongside
    // the file insert. See task 06-15-pdf-ocr-searchable.
    needsOcr = false,
  } = req.body;
  if (temp) {
    try {
      const datetime = new Date();
      const timeStr = datetime.toISOString().replace(/[-:]/g, '').replace('T', '').slice(0, 10);
      const userStr = ctx.userNo.slice(0, 8);
      const fileKey = `temp/img/${timeStr}/${userStr}/${fileName}`;
      const bucketName = process.env['TEMP_STORAGE_PUBLIC_BUCKET_NAME'] || '';
      const uploadUrl = await getUploadSignedUrl(fileKey, fileSize, 1800, bucketName);
      const downloadUrl = await getDownloadSignedUrl(fileKey, 3 * 86400, bucketName);
      const pathname = new URL(downloadUrl).pathname;
      const publicBaseUrl = READEST_PUBLIC_STORAGE_BASE_URL;
      const publicDownloadUrl = `${publicBaseUrl}${pathname.replace(`/${bucketName}`, '')}`;
      return res.status(200).json({
        uploadUrl,
        downloadUrl: publicDownloadUrl,
      });
    } catch (error) {
      console.error('Error creating presigned post for temp file:', error);
      return res.status(500).json({ error: 'Could not create presigned post' });
    }
  }

  try {
    if (!fileName || !fileSize) {
      return res.status(400).json({ error: 'Missing file info' });
    }

    const fileKey = `${ctx.userNo}/${fileName}`;
    const supabase = getSupabaseAdmin();
    // Inline per-user filter — `scopeToUser` would overflow tsgo's deep
    // generic instantiation on a literal `.from('files')` builder. CI
    // grep enforces ownership at the source level.
    const { data: existingRecord, error: fetchError } = await supabase
      .from('files')
      .select('*')
      .eq('user_id', ctx.userNo)
      .eq('file_key', fileKey)
      .limit(1)
      .single();

    if (fetchError && fetchError.code !== 'PGRST116') {
      return res.status(500).json({ error: fetchError.message });
    }
    let objSize = fileSize;
    if (existingRecord) {
      objSize = existingRecord.file_size;
    } else {
      const { data: inserted, error: insertError } = await supabase
        .from('files')
        .insert([
          {
            user_id: ctx.userNo,
            book_hash: bookHash ?? null,
            replica_kind: replicaKind ?? null,
            replica_id: replicaId ?? null,
            file_key: fileKey,
            file_size: fileSize,
          },
        ])
        .select()
        .single();
      console.log('Inserted record:', inserted);
      if (insertError) return res.status(500).json({ error: insertError.message });
    }

    // Dormant OCR enqueue (task 06-15-pdf-ocr-searchable, PR1). Only fires when
    // the client explicitly flags a scanned PDF, which it does NOT do in PR1 —
    // so this is a no-op today and keeps the upload path's behavior unchanged.
    // `book_hash` is the original scanned file's hash (same key as files/books);
    // `src_key` is the object key the file is being uploaded to. A worker (PR2)
    // polls `ocr_jobs`. Failure to enqueue must not break the upload itself.
    if (needsOcr && bookHash) {
      const { error: ocrError } = await supabase.from('ocr_jobs').insert([
        {
          user_id: ctx.userNo,
          book_hash: bookHash,
          src_key: fileKey,
          status: 'pending',
        },
      ]);
      if (ocrError) {
        console.error('Failed to enqueue OCR job:', ocrError.message);
      }
    }

    try {
      const uploadUrl = await getUploadSignedUrl(fileKey, objSize, 1800);

      // Post-SSO: per-plan storage quota is gone. `usage`/`quota` kept as
      // zero placeholders so existing client code that destructures them
      // doesn't crash.
      res.status(200).json({
        uploadUrl,
        fileKey,
        usage: 0,
        quota: 0,
      });
    } catch (error) {
      console.error('Error creating presigned post:', error);
      res.status(500).json({ error: 'Could not create presigned post' });
    }
  } catch (error) {
    console.error(error);
    return res.status(500).json({ error: 'Something went wrong' });
  }
}
