# P6: Bridge admin binary files to user-app download path

## Goal

Plan B P1-P5 同步了 DB row 但没桥接 binary 文件。Admin 上传的 binary 在 admin MinIO 全局路径 `books/raw/<hash>.<ext>`，user-app 下载逻辑用 user-scoped `<userId>/Readest/Books/<hash>/<title>.<ext>` 路径找文件 → 404。P6 让 user 点击 admin 同步来的书后能真下载到 binary。

## Discovered constraints (auto-context)

### Storage 现状

- **两个独立 MinIO instance**：admin 端口 9100 / user-app 端口 9000；不同 bucket 名（user-app `readest-files`）；凭证不同
- User-app `processFileKeys` (`apps/readest-app/src/pages/api/storage/download.ts:78`) 流程：
  1. Step 1: 查 Supabase `files` 表（不是 `books`！）by `user_id + file_key`
  2. Step 2 fallback: missing 时按 `book_hash + extension` 再查 `files` 表
  3. Step 3: `getDownloadSignedUrl(file_key, 1800)` → presigned URL → handler redirect 给 client
- **Plan B fan-out 只写 Supabase `books` 表 不写 `files` 表** → admin sync 来的书 step1/2 都 miss → 404

### Why presigned URL 不能跨 MinIO

- Presigned URL 在哪个 MinIO 签的就只能在哪个 MinIO 用
- user-app S3 client 无法给 admin MinIO 上的 object 签名
- 跨 instance 拿 binary 必须 server-side fetch + stream

### 现有可复用基础

- user-app `.env.local` 已配 `ADMIN_API_BASE_URL=http://localhost:3001` + `CRON_SECRET=<shared>`（P4 deliverable）
- admin app `.env` 已配同样的 `CRON_SECRET`
- admin 已有 P2/P3/P4 Bearer auth pattern (`/api/admin/sync-tick` etc.)
- fileKey 格式 `<userId>/Readest/Books/<hash>/<filename>` 可 reliable 提取 hash (split('/')[3])

## Design Decisions (按推荐已定)

### D1. Architecture: admin HTTP endpoint as binary source

不让 user-app 直连 admin MinIO（保持服务隔离 + 凭证不暴露），而是让 admin 暴露一个 HTTP endpoint 把 binary 流式发出去。user-app server-side fetch admin endpoint 拿 stream 再转发给 client。

### D2. New admin endpoint `GET /api/admin/binary?hash=<book_hash>`

- Bearer `${CRON_SECRET}` auth
- 查 admin DB `books` WHERE `hash = X` → 拿 `file_key`
- admin S3 `getObject(file_key)` → stream binary to response
- Response headers:
  - `Content-Type: application/octet-stream`
  - `Content-Length: <file_size>`
  - `Content-Disposition: attachment; filename="<hash>.<ext>"`
- 错误: hash not found → 404 / S3 fail → 502 / auth fail → 401

### D3. user-app download fallback in `processFileKeys`

在 step 2 fallback 之后加 step 3：

- 对仍 missing 的 fileKeys，提取 hash + extension（同 step 2 解析逻辑）
- 若 `ADMIN_API_BASE_URL` + `CRON_SECRET` env 都配了，调 admin endpoint `HEAD /api/admin/binary?hash=X`（轻量 existence check）
- 若 200 → 标记该 fileKey 为 "admin source" 用 sentinel URL（特殊 marker）
- 处理时机：handler 检查 sentinel 后走 stream path 而不是 redirect

### D4. download.ts handler stream path

Single GET `?fileKey=...`:

- processFileKeys 返回 sentinel `__admin_stream__:<hash>:<ext>` 时
- handler 不 redirect，改为 fetch admin endpoint `GET /api/admin/binary?hash=X` (Bearer CRON_SECRET)
- pipe response body to res
- Headers 转发: Content-Type / Content-Length / Content-Disposition

Bulk POST `{ fileKeys }`:

- 对 admin source 的 fileKey 在 returned map 里值改成 `${origin}/api/storage/download?fileKey=<original>` —— client 后续走 single GET path 拿 stream
- 这样不破坏 bulk endpoint 类型契约

### D5. Idempotent + no caching in user-app S3

P6 MVP 不把 admin binary 写一份到 user-app S3（避免存储复杂度）。每次下载都走 admin proxy。

- 优点：admin 是 single source of truth，删了立即生效
- 缺点：每次下载都过 user-app server + admin server，比 presigned 拉 MinIO 慢一点（demo 可接受）
- 后续优化（独立 task）：第一次下载后 stream 同时写入 user-app S3，下次直接命中

### D6. Failure handling

- admin endpoint 401/404/500 → user-app download API 返回 502 "Failed to fetch admin binary"
- admin endpoint timeout → user-app 502 with timeout message
- 客户端见 5xx 自动 retry（已有 fetchWithAuth retry logic）

### D7. Security

- admin endpoint Bearer CRON_SECRET 保证只有内部 service 能拉
- user-app server 转发时不暴露 CRON_SECRET 给 client
- user-app handler 仍要做 user auth（已有 ctx 检查）确认 user 能看到这本书：
  - 调 admin 前查 Supabase `books` WHERE `user_id = ctx.userNo` AND `book_hash = X` AND `deleted_at IS NULL`
  - 没匹配 row → 403（user 没权限看这本，即使 admin 有 binary）

## Requirements

1. 新增 admin endpoint `apps/readest-admin/src/app/api/admin/binary/route.ts` (GET + HEAD, Bearer CRON_SECRET, stream binary by hash from admin S3)
2. 改 user-app `apps/readest-app/src/pages/api/storage/download.ts`:
   - 在 processFileKeys 加 step 3 fallback
   - 给 sentinel URL 走特殊 stream path
   - GET single fileKey 时检查 sentinel → server-side fetch admin endpoint → pipe stream
   - 在 stream 前 verify Supabase books row 存在（user 权限）
3. 复用 user-app 已配的 `ADMIN_API_BASE_URL` + `CRON_SECRET` env（缺则 silent skip fallback，保留现有 404 行为）
4. 单测：
   - admin binary endpoint 401 / 404 (hash missing) / 200 (stream OK) / 500 (S3 fail)
   - user-app download fallback：step 1+2 miss + admin has hash + supabase books has row → 200 stream
   - user-app download fallback：step 1+2 miss + admin has hash BUT supabase books no row → 403
   - user-app download fallback：admin endpoint 404 → 404
5. 主 session curl 实测：先点 admin 同步来的书（有 binary 的 admin book），看下载成功

## Acceptance Criteria

- [ ] AC-1 admin `/api/admin/binary` endpoint Bearer auth + stream by hash
- [ ] AC-2 user-app processFileKeys step3 fallback 提取 hash + 调 admin HEAD 标 sentinel
- [ ] AC-3 user-app download handler 检测 sentinel → server-side stream
- [ ] AC-4 user 权限校验：supabase books row 必须 alive 才允许 stream
- [ ] AC-5 Env 缺失时 silent skip（保留现有 404 行为）
- [ ] AC-6 单测覆盖 admin endpoint + user-app fallback 路径
- [ ] AC-7 lint / typecheck / 测试全过
- [ ] AC-8 主 session 浏览器实测：点击 admin 同步来的真书（hash 在 admin DB 且 binary 在 admin S3）下载成功

## Definition of Done

- AC 全过
- 主 session 实测（admin DB 真有 binary 的书，user 点击下载成功）
- commit message 写明 user 端额外 ops：无（env 已配，admin migration 已跑）

## Out of Scope

- 持久化 admin binary 到 user-app S3（后续 cache 优化）
- 跨 admin instance 多副本（demo 不需要）
- Range request 支持（断点续传 - 不是 MVP）
- Bulk POST 路径 admin source 直接 stream（保持 single GET 走 stream / bulk 通过 sentinel URL 让 client 走 single）

## Technical Approach

### admin endpoint `/api/admin/binary/route.ts`

```ts
import { NextResponse, type NextRequest } from 'next/server';
import { eq } from 'drizzle-orm';
import { GetObjectCommand } from '@aws-sdk/client-s3';
import { getDb } from '@/db/client';
import { books } from '@/db/schema';
import { s3Client, S3_BUCKET } from '@/libs/storage'; // adapt to existing admin S3 client

export const runtime = 'nodejs';

async function authz(req: NextRequest): Promise<NextResponse | null> {
  const cronSecret = process.env['CRON_SECRET'];
  if (!cronSecret)
    return NextResponse.json({ error: 'CRON_SECRET not configured' }, { status: 500 });
  if (req.headers.get('authorization') !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  return null;
}

export async function HEAD(req: NextRequest) {
  const fail = await authz(req);
  if (fail) return fail;
  const hash = new URL(req.url).searchParams.get('hash');
  if (!hash) return new NextResponse(null, { status: 400 });
  const db = getDb();
  const [row] = await db
    .select({ fileKey: books.fileKey, fileSize: books.fileSize })
    .from(books)
    .where(eq(books.hash, hash))
    .limit(1);
  if (!row) return new NextResponse(null, { status: 404 });
  return new NextResponse(null, {
    status: 200,
    headers: { 'Content-Length': String(row.fileSize) },
  });
}

export async function GET(req: NextRequest) {
  const fail = await authz(req);
  if (fail) return fail;
  const hash = new URL(req.url).searchParams.get('hash');
  if (!hash) return NextResponse.json({ error: 'Missing hash' }, { status: 400 });
  const db = getDb();
  const [row] = await db
    .select({ fileKey: books.fileKey, fileSize: books.fileSize, format: books.format })
    .from(books)
    .where(eq(books.hash, hash))
    .limit(1);
  if (!row) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  try {
    const out = await s3Client.send(new GetObjectCommand({ Bucket: S3_BUCKET, Key: row.fileKey }));
    if (!out.Body) return NextResponse.json({ error: 'Empty body' }, { status: 502 });
    const ext = row.format.toLowerCase();
    const stream = out.Body.transformToWebStream();
    return new NextResponse(stream, {
      status: 200,
      headers: {
        'Content-Type': 'application/octet-stream',
        'Content-Length': String(row.fileSize),
        'Content-Disposition': `attachment; filename="${hash}.${ext}"`,
      },
    });
  } catch (err) {
    console.error('[admin/binary] S3 fail', err);
    return NextResponse.json({ error: 'S3 fetch failed' }, { status: 502 });
  }
}
```

Need to find existing admin S3 client/bucket binding. Likely `apps/readest-admin/src/libs/storage.ts` has `putObject` etc. Reuse the same S3 client.

### user-app download.ts fallback

In `processFileKeys`, after step 2 fallback, add:

```ts
// Step 3 fallback: admin sync source (Plan B P6)
const stillMissing = fileKeys.filter((k) => !fileRecordMap.has(k));
if (stillMissing.length > 0 && process.env['ADMIN_API_BASE_URL'] && process.env['CRON_SECRET']) {
  for (const key of stillMissing) {
    const parts = key.split('/');
    if (parts.length !== 5 || parts[1] !== 'Readest' || parts[2] !== 'Books') continue;
    const hash = parts[3]!;
    const filename = parts[4]!;
    const ext = filename.split('.').pop() || '';
    // verify user permission via supabase books row
    const { data: bookRow } = await supabase
      .from('books')
      .select('user_id, book_hash')
      .eq('user_id', userId)
      .eq('book_hash', hash)
      .is('deleted_at', null)
      .maybeSingle();
    if (!bookRow) continue;
    // probe admin
    try {
      const headResp = await fetch(
        `${process.env['ADMIN_API_BASE_URL']}/api/admin/binary?hash=${encodeURIComponent(hash)}`,
        { method: 'HEAD', headers: { Authorization: `Bearer ${process.env['CRON_SECRET']}` } },
      );
      if (headResp.ok) {
        fileRecordMap.set(key, {
          user_id: userId,
          file_key: `__admin_stream__:${hash}:${ext}`,
          book_hash: hash,
        });
      }
    } catch {
      /* silent */
    }
  }
}
```

In step 4 (signed URL generation), detect sentinel:

```ts
if (fileRecord.file_key.startsWith('__admin_stream__:')) {
  return { fileKey, downloadUrl: `__admin_stream__:${fileRecord.book_hash}` }; // marker
}
```

In single GET handler (line 43-50):

```ts
const downloadUrlsMap = await processFileKeys([fileKey], ctx);
const downloadUrl = downloadUrlsMap[fileKey];
if (!downloadUrl) return res.status(404).json({ error: 'File not found' });

if (downloadUrl.startsWith('__admin_stream__:')) {
  const hash = downloadUrl.slice('__admin_stream__:'.length);
  return await streamFromAdmin(res, hash);
}

return res.redirect(downloadUrl);
```

Where `streamFromAdmin(res, hash)`:

```ts
async function streamFromAdmin(res: NextApiResponse, hash: string) {
  const resp = await fetch(
    `${process.env['ADMIN_API_BASE_URL']}/api/admin/binary?hash=${encodeURIComponent(hash)}`,
    { headers: { Authorization: `Bearer ${process.env['CRON_SECRET']}` } },
  );
  if (!resp.ok || !resp.body) {
    return res.status(502).json({ error: 'Failed to fetch admin binary' });
  }
  res.setHeader('Content-Type', resp.headers.get('content-type') ?? 'application/octet-stream');
  const len = resp.headers.get('content-length');
  if (len) res.setHeader('Content-Length', len);
  const disp = resp.headers.get('content-disposition');
  if (disp) res.setHeader('Content-Disposition', disp);
  res.status(200);
  // Web ReadableStream → Node response
  const reader = resp.body.getReader();
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    res.write(Buffer.from(value));
  }
  res.end();
}
```

### Bulk POST handler

For each fileKey that maps to `__admin_stream__:<hash>` sentinel: rewrite to a user-app URL `${origin}/api/storage/download?fileKey=<original>` so client goes back through single GET path.

```ts
const origin = req.headers['origin'] || `http://${req.headers['host']}`;
results.forEach((r) => {
  if (r.value.downloadUrl?.startsWith('__admin_stream__:')) {
    downloadUrls[r.value.fileKey] =
      `${origin}/api/storage/download?fileKey=${encodeURIComponent(r.value.fileKey)}`;
  } else {
    downloadUrls[r.value.fileKey] = r.value.downloadUrl;
  }
});
```

Client treats this as a normal download URL and the second hit lands on the single GET path → streamFromAdmin.

## Decision (ADR-lite)

**Context**: Plan B P1-P5 完成 DB row 同步但 binary 跨 MinIO instance 没桥接，user 点 admin 同步来的书 404。

**Decision**: 不直连 admin MinIO（保持服务边界），admin 暴露 HTTP binary endpoint，user-app server-side fetch + stream + 转发。每次下载实时回源，不在 user-app S3 cache。

**Consequences**:

- ✅ admin 是 binary 单一可信源；删除立即生效；user-app 不需要 admin S3 凭证
- ✅ 复用 P4 已配的 ADMIN_API_BASE_URL + CRON_SECRET
- ✅ Env 缺失时 silent fallback skip，保留原 404 行为
- ⚠️ 每次下载多一跳（admin server + user-app server），demo 性能可接受；未来加 user-app S3 cache 是独立 optimization task
- ⚠️ Range request 暂不支持（需要 stream pipe 支持 Range header pass-through，MVP 不做）

## Out of Scope

- Persist admin binary to user-app S3 after first download (caching)
- Range request / resumable download
- Bulk download direct streaming (kept simple via sentinel + single GET)
- Re-encoding / format conversion

## Technical Notes

- admin S3 client lib: `apps/readest-admin/src/libs/storage.ts` (TBD existing helper for getObject)
- user-app download impl: `apps/readest-app/src/pages/api/storage/download.ts` (single GET line 26-50; bulk POST line 53-72; processFileKeys line 78-181)
- env keys: `ADMIN_API_BASE_URL`, `CRON_SECRET` (both already configured)
- fileKey format: `<userId>/Readest/Books/<hash>/<title>.<ext>` (split('/')[3] = hash)
- supabase books permission check uses `.eq('user_id', userId).eq('book_hash', hash).is('deleted_at', null)`
