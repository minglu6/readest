# Research: PR1 后端/DB 落点 — `ocr_jobs` 表 migration + `upload.ts` 入队能力

- **Query**: 为「ocr_jobs 表 migration + upload.ts 入队」深挖落点：migration 规范 / RLS 与权限 / PostgREST schema 刷新 / upload.ts 入队点 / ocr_jobs DDL 草案
- **Scope**: internal（全部基于本仓实际编排）
- **Date**: 2026-06-15
- **前置**：见 `research/sync-mechanism.md`（books PK `(user_id, book_hash)`）、`research/trigger-options.md`（选定方案 A：应用层在 `upload.ts` 入队 + `ocr_jobs` 表 + worker 轮询）

---

## 关键结论速览（先看这条）

1. **migration 编号接 `013_`**，文件放 `docker/volumes/db/migrations/013_<slug>.sql`，并**必须**在 `docker/compose.yaml` db volumes 列表追加一行挂载（编号前缀 `113-`）——否则 fresh `docker compose up` 不会执行它。
2. **本栈是 service-role-only**（SSO 后无 anon/authenticated JWT 在跑）。RLS 仍 ENABLE 但仅作默认拒绝兜底；所有 API 路由和 worker 都用 service_role key，**bypass RLS**。`ocr_jobs` 照抄此范式：`ENABLE ROW LEVEL SECURITY` + 4 条 `auth.uid()=user_id` policy（兜底）+ `GRANT ALL ... TO service_role`。
3. **`upload.ts` 用 `getSupabaseAdmin()`（service_role）**，在 `:74-90` insert `public.files`。同一 handler 里 insert `ocr_jobs` **复用同一个 `supabase` 变量**即可。
4. **PostgREST schema 刷新本仓无先例**：migration 只在 fresh DB 的 init 阶段跑（rest 容器晚于 db 启动，自然冷启动即带新 schema）。**对运行中的库**需手动 `NOTIFY pgrst, 'reload schema';` 或重启 rest 容器（见 §3 落地命令）。
5. **`user_id` 是 text 不是 uuid**：migration 012 已把全部 `user_id` 从 `uuid` 改成 `text`（存 Sungrow `userNo`）。`ocr_jobs.user_id` 必须用 `text`，且 **不能**加 `REFERENCES auth.users`（012 已剥离所有 auth.users FK）。

---

## 1. Migration 规范

### 1.1 完整文件清单

`docker/volumes/db/` 结构（来源：目录遍历）：

| 文件                                                    | 作用                                                                                                                               |
| ------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `roles.sql`                                             | 设角色密码（authenticator / pgbouncer / supabase_auth_admin / supabase_storage_admin）                                             |
| `jwt.sql`                                               | JWT 相关                                                                                                                           |
| `init/schema.sql`                                       | 基础 schema：`books` / `book_configs` / `book_notes` / `files` 四表 + RLS + GRANT（110 行）                                        |
| `migrations/001_add_rsvp_position.sql`                  | ALTER 加列                                                                                                                         |
| `migrations/002_add_book_shares.sql`                    | CREATE TABLE + RLS + SECURITY DEFINER 函数（012 已 DROP 此表）                                                                     |
| `migrations/003_add_replicas.sql`                       | CREATE TABLE `replica_keys` + `replicas`（带 CHECK、RLS、索引）                                                                    |
| `migrations/004_crdt_merge_replica_fn.sql`              | CREATE FUNCTION + GRANT EXECUTE                                                                                                    |
| `migrations/005_replica_manifest_cursor_updated_at.sql` | 重定义函数                                                                                                                         |
| `migrations/006_replica_more_kinds.sql`                 | DROP/ADD CONSTRAINT（改 CHECK 允许值）                                                                                             |
| `migrations/007_files_replica_grouping.sql`             | **ALTER `files` 加列 `replica_kind`/`replica_id` + 索引**（最贴近「给现有表加东西」的范例）                                        |
| `migrations/008_replica_keys_rpcs.sql`                  | `CREATE EXTENSION pgcrypto` + 函数 + GRANT                                                                                         |
| `migrations/009_replica_opds_catalog.sql`               | —                                                                                                                                  |
| `migrations/010_replica_keys_forget.sql`                | 函数 + GRANT                                                                                                                       |
| `migrations/011_replica_settings.sql`                   | —                                                                                                                                  |
| `migrations/012_sso_identity_migration.sql`             | 大型多段 migration：DROP book_shares、剥 auth.users FK、`user_id uuid→text`、重定义 RPC、`GRANT ALL ... TO service_role`（297 行） |

### 1.2 命名约定

- 三位零填充编号 + `_` + snake*case 描述：`NNN*<short_desc>.sql`（如 `007_files_replica_grouping.sql`）。
- **新表应命名**：`013_add_ocr_jobs.sql`（动词 `add_` 前缀见 001/002/003；007 用 `files_replica_grouping` 描述式亦可，但「新建表」用 `add_<table>` 更贴 002/003）。
- **无日期前缀**，纯序号。

### 1.3 migration 如何被执行（关键约束）

`docker/compose.yaml:8-26` —— 全部通过 Postgres `docker-entrypoint-initdb.d/init-scripts/` 挂载，**按文件名字母序**执行：

```yaml
# docker/compose.yaml:11-25
- ./volumes/db/init/schema.sql:/docker-entrypoint-initdb.d/init-scripts/100-schema.sql:Z
- ./volumes/db/migrations/001_add_rsvp_position.sql:/docker-entrypoint-initdb.d/init-scripts/101-001_add_rsvp_position.sql:Z
...
- ./volumes/db/migrations/012_sso_identity_migration.sql:/docker-entrypoint-initdb.d/init-scripts/112-012_sso_identity_migration.sql:Z
```

注释 `compose.yaml:12-13`：「Postgres init scripts run alphabetically. Mount each migration after the base schema so 001..012 apply in order on a fresh `docker compose up`.」

⚠️ **两处都要改**才能让 `013` 生效：

1. 新建 `docker/volumes/db/migrations/013_add_ocr_jobs.sql`
2. 在 `compose.yaml` 第 25 行后追加：
   ```yaml
   - ./volumes/db/migrations/013_add_ocr_jobs.sql:/docker-entrypoint-initdb.d/init-scripts/113-013_add_ocr_jobs.sql:Z
   ```

⚠️ **init 脚本只在「数据卷为空（fresh）」时跑一次**（`db-data` named volume，`compose.yaml:26`）。对已有数据的库，新 migration **不会**自动应用——需手动 `psql` 执行（见 §3）。

### 1.4 一个现有 migration 怎么 CREATE TABLE（RLS / GRANT / 索引 / 触发器）

**最佳范本：`003_add_replicas.sql` 的 `replica_keys`（`docker/volumes/db/migrations/003_add_replicas.sql:13-30`）** 与 **`002_add_book_shares.sql:3-40`**：

- CREATE TABLE 用 `IF NOT EXISTS`（003/002 都用，001/007 ALTER 用 `ADD COLUMN IF NOT EXISTS`）——幂等。
- 主键写法：`CONSTRAINT <table>_pkey PRIMARY KEY (...)`。
- 时间戳列：`timestamp with time zone NOT NULL DEFAULT now()`（002/003）；schema.sql 的旧表用 `NULL DEFAULT now()`。
- 索引：`CREATE INDEX IF NOT EXISTS idx_<table>_<cols> ON public.<table> (...)`（002:28-29、003:72-73、007:14-15）。
- RLS：`ALTER TABLE public.<t> ENABLE ROW LEVEL SECURITY;` + 4 条 policy（见 §2）。
- **触发器**：⚠️ **本仓全无 `CREATE TRIGGER` / `BEFORE UPDATE` / moddatetime**（grep `docker/volumes/db/` 零命中）。`updated_at` 仅靠 `DEFAULT now()` 设初值，**更新由应用层手动写**（不是 DB 触发器维护）。`ocr_jobs.updated_at` 同理——worker 回写时自己带 `updated_at: new Date()`，不要引入触发器（破坏现有约定）。

---

## 2. RLS 与权限

### 2.1 books / files 的 RLS 与 GRANT 现状

**schema.sql（基础定义）**：

- `books`：`ENABLE ROW LEVEL SECURITY`（`schema.sql:27`）+ 4 条 policy `(SELECT auth.uid()) = user_id`（`:28-31`，`TO authenticated`）。
- `files`：`ENABLE ROW LEVEL SECURITY`（`schema.sql:101`）+ 4 条 policy（`:102-105`，注意 `files_select` 还带 `deleted_at IS NULL`）。
- GRANT：`GRANT ALL ON public.<table> TO authenticated;`（`schema.sql:107-110`）。

**migration 012 之后（当前真实状态）**：

- 012 头注释（`012_sso_identity_migration.sql:22-32`）明确：**ADR-2 — RLS 保持 ENABLED 让非 service-role 连接默认拒绝；API 路由用 service-role key bypass RLS**。
- 012 剥离了所有 `auth.users` FK（`user_id uuid → text`，ADR-3，`:28`）。
- 012 追加 `GRANT ALL ON public.<table> TO service_role;`（`:291-296`，覆盖 books/book_configs/book_notes/files/replicas/replica_keys）。
- `schema.sql` 里 `TO authenticated` 的旧 GRANT 保留但「unused after PR2」（`012:287-289`）。

> ⚠️ 注意 books 在 schema.sql 里仍是 `CONSTRAINT books_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users` + `user_id uuid`（`schema.sql:5,24`），但 **012 在运行时已把它改成 text 并 drop 了 FK**。读 schema.sql 会误以为还是 uuid+FK——以 012 为准。

### 2.2 三角色 GRANT 模式

| 角色            | 用途                                                                                                        | 出现处                                                                                                |
| --------------- | ----------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `service_role`  | **所有 API 路由 + worker 用这个**，bypass RLS                                                               | `GRANT ALL ... TO service_role`（`012:291-296`）；SECURITY DEFINER 函数也 grant 给它（`012:279-281`） |
| `authenticated` | SSO 后实际不用（无 JWT），GRANT 保留备未来恢复 RLS                                                          | `schema.sql:107-110`、各 policy `TO authenticated`                                                    |
| `anon`          | PostgREST 默认角色（`PGRST_DB_ANON_ROLE: anon`，`compose.yaml:97`）；仅 SECURITY DEFINER 公共函数显式 grant | `002:62-63`（`TO anon, authenticated, service_role`）                                                 |

### 2.3 ocr_jobs 应怎么写 RLS + worker 用什么角色

- **worker 用 `service_role`**（与 upload.ts 服务端同一身份）。凭证：`SERVICE_ROLE_KEY`（`docker/.env.example:18`，compose 注入为 `SUPABASE_SERVICE_ROLE_KEY`，`compose.yaml:165`）。
- worker 访问路径二选一：① PostgREST `/rest/v1/ocr_jobs`（经 Kong `:7000` 或内网 `rest:3000`，带 `Authorization: Bearer <service_role_key>` + `apikey` 头）；② 直连 PG（`postgres://...@db:5432`）。**两者都 bypass RLS**（service_role 是 BYPASSRLS / 被 grant ALL）。
- `ocr_jobs` 的 RLS **照抄现有范式即可**（兜底，service_role 不受其约束）：
  ```sql
  ALTER TABLE public.ocr_jobs ENABLE ROW LEVEL SECURITY;
  CREATE POLICY ocr_jobs_select ON public.ocr_jobs FOR SELECT TO authenticated USING ((SELECT auth.uid()) = user_id);
  CREATE POLICY ocr_jobs_insert ON public.ocr_jobs FOR INSERT TO authenticated WITH CHECK ((SELECT auth.uid()) = user_id);
  CREATE POLICY ocr_jobs_update ON public.ocr_jobs FOR UPDATE TO authenticated USING ((SELECT auth.uid()) = user_id);
  CREATE POLICY ocr_jobs_delete ON public.ocr_jobs FOR DELETE TO authenticated USING ((SELECT auth.uid()) = user_id);
  GRANT ALL ON public.ocr_jobs TO service_role;
  ```
  > ⚠️ `user_id` 现在是 `text`，而 `auth.uid()` 返回 `uuid`。在 service-role-only 栈里这些 policy 永远命中不到（无 authenticated JWT），所以是死兜底，类型不匹配不会在运行时报错（policy 不被求值）。若要语义干净也可只 `ENABLE RLS` 不写 policy（= 对非 service_role 全拒绝），与 012 的「default-deny」意图一致。**保险起见沿用四条 policy 与现有表对齐**，避免 reviewer 误判遗漏。
  > GRANT 也可顺手补 `TO authenticated`（与 schema.sql 一致），但 SSO 后无实际作用。

---

## 3. PostgREST schema cache 刷新

### 3.1 本仓现状（无显式刷新先例）

- grep `docker/volumes/db/` + `docker/` 全量 `reload schema` / `NOTIFY pgrst` / `pgrst.*reload` → **零命中**。本仓所有 migration 都**没有**末尾 `NOTIFY pgrst, 'reload schema';`。
- 原因：migration 只在 **fresh `docker compose up`** 的 init 阶段跑（`db-data` 空卷时，`compose.yaml:26`），而 `rest` 容器（PostgREST v14.3，`compose.yaml:90-102`）启动时机晚于 db init 完成，**冷启动时自然读到完整 schema**，不需要刷新。
- `rest` 服务：`PGRST_DB_SCHEMAS` 暴露 `public,graphql_public`（`docker/.env:31`、`.env.example:42`）——`public.ocr_jobs` 在暴露范围内，PostgREST 会自动暴露 `/rest/v1/ocr_jobs`（冷启动后）。
- PostgREST v14 默认监听 `NOTIFY pgrst` 频道（内置 schema-cache reload listener），无需额外配置 `PGRST_DB_CHANNEL`。

### 3.2 落地命令（对「运行中的库」加表后）

若 worker 走 PostgREST 且表是在运行中的库新加的（非 fresh 卷），需让 PostgREST 重新加载 schema cache，否则 `/rest/v1/ocr_jobs` 返回 404。三选一：

```bash
# 方式 A（推荐，零停机）：对运行中的 db 发 NOTIFY，PostgREST 监听到即热重载
docker exec -i supabase-db psql -U postgres -d postgres -c "NOTIFY pgrst, 'reload schema';"
```

```sql
-- 方式 A 也可作为 migration 文件最后一行（让运行中库手动 psql 执行该 migration 时顺带刷新）
-- 注意：fresh init 阶段执行到这行时 rest 容器可能尚未起，NOTIFY 无监听者会被丢弃（无害）
NOTIFY pgrst, 'reload schema';
```

```bash
# 方式 B：重启 rest 容器（冷启动重读 schema）
docker compose -f docker/compose.yaml restart rest
# 或：docker restart supabase-rest
```

```bash
# 方式 C（手动应用 013 到已有库 + 刷新，一条龙）
docker exec -i supabase-db psql -U postgres -d postgres \
  < docker/volumes/db/migrations/013_add_ocr_jobs.sql
docker exec -i supabase-db psql -U postgres -d postgres -c "NOTIFY pgrst, 'reload schema';"
```

> 若 worker **直连 PG**（不走 PostgREST），则 schema cache 刷新**完全无关**——PG 本身不缓存表定义。
> `docker/README.md` 未提及任何 migration 重放 / schema reload 流程（只讲 fresh `docker compose up`）。本任务若需「对已有 UAT 库加表」属新场景，按上述命令落地。

---

## 4. upload.ts 入队落点

### 4.1 用什么 DB client

`apps/readest-app/src/pages/api/storage/upload.ts`：

- import：`import { buildUserContext, getSupabaseAdmin } from '@/utils/supabaseAdmin';`（`:4`）
- `getSupabaseAdmin()`（`src/utils/supabaseAdmin.ts:23-41`）= `@supabase/supabase-js` `createClient(url, SUPABASE_SERVICE_ROLE_KEY, {...})`，**service-role 客户端，bypass RLS**。单例缓存。
- ⚠️ 该模块顶部注释（`supabaseAdmin.ts:9-18`）：DANGER，server-only，禁止进客户端 bundle，禁止 log key。

`upload.ts` insert files 行（`:55-90`）：

```ts
const fileKey = `${ctx.userNo}/${fileName}`; // :54
const supabase = getSupabaseAdmin(); // :55
// ... select 查重 :59-65 ...
const { data: inserted, error: insertError } = await supabase // :74
  .from('files')
  .insert([
    {
      user_id: ctx.userNo, // text，= Sungrow userNo，books/files 的 PK
      book_hash: bookHash ?? null,
      replica_kind: replicaKind ?? null,
      replica_id: replicaId ?? null,
      file_key: fileKey,
      file_size: fileSize,
    },
  ])
  .select()
  .single(); // :87
```

### 4.2 同 handler 里 insert ocr_jobs 复用哪个 client

**复用同一个 `supabase` 变量**（已是 service_role）。在 `:90`（insertError 检查后）/ 拿到 `inserted` 后追加：

```ts
// 仅当扫描件 PDF 时入队（needsOcr 见 §4.4）
if (needsOcr) {
  const { error: ocrErr } = await supabase.from('ocr_jobs').insert([
    {
      user_id: ctx.userNo,
      meta_hash: bookHash ?? null, // 见下方字段映射讨论
      src_key: fileKey,
      status: 'pending',
    },
  ]);
  if (ocrErr) console.error('ocr_jobs enqueue failed:', ocrErr); // 非致命：不阻塞预签名 URL 返回
}
```

> 设计取舍（来自 `trigger-options.md:88` 的 caveat）：入队发生在「拿到预签名 URL 时」而非「字节真正落桶后」。worker 取对象前需对 MinIO `headObject`（`src/utils/s3.ts` 已有）确认就绪 + 重试；或客户端 PUT 成功后再回调确认接口置 ready。**本研究只负责入队落点，确认机制留实现阶段定。**

### 4.3 客户端请求体现有字段结构

**端点定义**：`src/libs/storage.ts:15` —— `upload: getAPIBaseUrl() + '/storage/upload'`。

**客户端调用处 `uploadFile`（`src/libs/storage.ts:42-78`）请求体（`:55-60`）**：

```ts
body: JSON.stringify({
  fileName: file.name,
  fileSize: file.size,
  bookHash,
  temp, // 默认 false
});
```

**另一调用 `uploadReplicaFile`（`src/libs/storage.ts:85-119`，`:99-105`）**：`{ fileName: cfp, fileSize, replicaKind, replicaId, temp: false }`。

**handler 解构（`upload.ts:26`）**：

```ts
const { fileName, fileSize, bookHash, replicaKind, replicaId, temp = false } = req.body;
```

**调用链（书籍上传）**：`uploadBook`（`src/services/cloudService.ts:144-184`）→ `uploadFileToCloud`（`:58-77`，传 `book.hash`）→ `uploadFile`（`storage.ts:71`，把 `hash` 作 `bookHash`）。书籍 PDF 走的就是这条，`bookHash` 已带上。

### 4.4 加 isScanned/needsOcr 标记的最小改动点

**两处**：

1. **客户端请求体**（`src/libs/storage.ts`）：
   - `uploadFile` 加一个可选参数 `needsOcr?: boolean`，塞进 body（`storage.ts:55-60`）。
   - 上游 `uploadFileToCloud`（`cloudService.ts:58-77`）/ `uploadBook`（`:144-184`）需把判定结果透传下来（如 PDF 且本地嗅探为扫描件）。
   - ⚠️ 扫描件判定逻辑（纯图像 / 无文本层）本仓**当前不存在**（`upload.ts` 只看 fileName/fileSize，无 MIME/内容嗅探）——见 `trigger-options.md:125`。判定在客户端做还是服务端 `headObject` 后做，属实现阶段决定。

2. **handler 解构 + 入队**（`src/pages/api/storage/upload.ts`）：
   - `:26` 解构加 `needsOcr = false`：`const { fileName, fileSize, bookHash, replicaKind, replicaId, temp = false, needsOcr = false } = req.body;`
   - `:90` 之后按 §4.2 的 `if (needsOcr) { ... insert ocr_jobs ... }`。

> **最小改动**：若先不做客户端嗅探，可让服务端用 `fileName.toLowerCase().endsWith('.pdf')` 粗判先入队，worker 取对象后再决定是否真跑 OCR（把「是否扫描件」判定下沉到 worker）。此路径**客户端零改动**，只动 `upload.ts`（解构 + 入队 + PDF 后缀判断）。`temp=true` 分支（`upload.ts:27-47`，临时图片）应排除，不入队。

---

## 5. `ocr_jobs` DDL 草案（可直接用）

结合 PRD 字段（user_id, meta_hash, src_key, status, attempts, result_key/result_hash, has_toc, error, created_at/updated_at）+ 现有表风格（`text` user_id、`text` book/meta hash、`timestamptz NOT NULL DEFAULT now()`、`IF NOT EXISTS`、复合索引、RLS 兜底 + service_role GRANT）。

**文件**：`docker/volumes/db/migrations/013_add_ocr_jobs.sql`

```sql
-- Migration 013: Add ocr_jobs table — server-side OCR work queue for
-- scanned PDFs. App-layer enqueue from /api/storage/upload (方案 A,
-- 见 .trellis/tasks/06-15-pdf-ocr-searchable/research/trigger-options.md).
-- A separate OCR worker container polls this table with the service_role
-- key, fetches the source object from MinIO, runs OCR, writes back result.
--
-- Conventions mirror 003_add_replicas.sql / 002_add_book_shares.sql:
--   - user_id is TEXT (Sungrow userNo) — migration 012 dropped uuid + auth.users FK.
--   - timestamps NOT NULL DEFAULT now(); updated_at maintained by the worker
--     in app code (this repo has no DB updated_at trigger by convention).
--   - RLS ENABLED as default-deny belt-and-suspenders; service_role bypasses it.

CREATE TABLE IF NOT EXISTS public.ocr_jobs (
  id          uuid NOT NULL DEFAULT gen_random_uuid(),
  user_id     text NOT NULL,
  -- 源对象在 MinIO 的 key（= upload.ts 的 fileKey: `${userNo}/${fileName}`）。
  -- 唯一约束防同一对象重复入队；worker upsert / 幂等也依赖它。
  src_key     text NOT NULL,
  -- 关联书籍：books/files 用 (user_id, book_hash)。PRD 写 meta_hash；
  -- upload.ts 当前透传的是 bookHash。二者择一对齐 books 主键语义：
  --   · 若按 book_hash 关联 → 改列名为 book_hash 并存 bookHash；
  --   · 若确实要 meta_hash（books.meta_hash 列存在但无人维护，schema.sql:7）→ 保留 meta_hash。
  -- 这里按 PRD 命名 meta_hash，存 upload.ts 传入的 bookHash（可空）。
  meta_hash   text NULL,
  status      text NOT NULL DEFAULT 'pending',
  attempts    integer NOT NULL DEFAULT 0,
  -- OCR 产出对象的 MinIO key 与其内容 hash（成功后由 worker 回写）。
  result_key  text NULL,
  result_hash text NULL,
  -- 输出 PDF 是否带书签/目录（OCR 引擎是否生成了 TOC）。
  has_toc     boolean NOT NULL DEFAULT false,
  -- 失败原因（status='failed' 时填）。
  error       text NULL,
  created_at  timestamp with time zone NOT NULL DEFAULT now(),
  updated_at  timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT ocr_jobs_pkey PRIMARY KEY (id),
  -- 一个源对象只排一个队（worker 重试走 attempts，不重复插行）。
  CONSTRAINT ocr_jobs_src_key_key UNIQUE (src_key),
  -- status 取值收口（参照 003 replicas 的 CHECK 兜底风格 + 应用层校验）。
  CONSTRAINT ocr_jobs_status_check
    CHECK (status IN ('pending', 'processing', 'done', 'failed'))
);

-- worker 拉取待办：WHERE status='pending' ORDER BY created_at。
CREATE INDEX IF NOT EXISTS idx_ocr_jobs_status_created
  ON public.ocr_jobs (status, created_at);
-- 按用户列出/统计（与 files 的 idx_files_user_id_* 风格一致）。
CREATE INDEX IF NOT EXISTS idx_ocr_jobs_user_id
  ON public.ocr_jobs (user_id);

-- RLS：默认拒绝兜底；service_role(BYPASSRLS) 不受约束。
-- policy 沿用现有四件套与其它表对齐（service-role-only 栈里这些 policy
-- 实际不被求值，auth.uid()/user_id 类型差异无运行时影响）。
ALTER TABLE public.ocr_jobs ENABLE ROW LEVEL SECURITY;
CREATE POLICY ocr_jobs_select ON public.ocr_jobs
  FOR SELECT TO authenticated USING ((SELECT auth.uid()) = user_id);
CREATE POLICY ocr_jobs_insert ON public.ocr_jobs
  FOR INSERT TO authenticated WITH CHECK ((SELECT auth.uid()) = user_id);
CREATE POLICY ocr_jobs_update ON public.ocr_jobs
  FOR UPDATE TO authenticated USING ((SELECT auth.uid()) = user_id);
CREATE POLICY ocr_jobs_delete ON public.ocr_jobs
  FOR DELETE TO authenticated USING ((SELECT auth.uid()) = user_id);

-- worker + upload.ts 都用 service_role。
GRANT ALL ON public.ocr_jobs TO service_role;
-- 与 schema.sql 对齐保留（SSO 后无实际 authenticated 连接，无害）。
GRANT ALL ON public.ocr_jobs TO authenticated;

-- 让运行中的 PostgREST 暴露新表（fresh init 时 rest 尚未起，NOTIFY 被丢弃，无害）。
NOTIFY pgrst, 'reload schema';
```

**同时改 `docker/compose.yaml`**（紧接 `:25` 后）：

```yaml
- ./volumes/db/migrations/013_add_ocr_jobs.sql:/docker-entrypoint-initdb.d/init-scripts/113-013_add_ocr_jobs.sql:Z
```

### 5.1 status 枚举取值（标注）

| 值           | 含义                                                  |
| ------------ | ----------------------------------------------------- |
| `pending`    | 已入队，worker 未取（insert 时默认）                  |
| `processing` | worker 取走、OCR 进行中（worker 置，+attempts）       |
| `done`       | OCR 完成，`result_key`/`result_hash`/`has_toc` 已回写 |
| `failed`     | 失败，`error` 填原因（达最大 attempts 后终态）        |

> CHECK 约束是兜底（参照 `replicas_kind_allowlist` 的「belt-and-suspenders」注释，`003:62-67`）；实际枚举校验建议同时在应用层做（与 `src/libs/replicaSchemas.ts` 的 KIND_ALLOWLIST 同款思路）。若需 worker 重试退避，`attempts` + `updated_at` 已够；如需独立 `next_attempt_at` 列可后续加。

---

## Caveats / Not Found

- **`meta_hash` vs `book_hash` 字段名待定**：PRD 写 `meta_hash`，但 `upload.ts` 透传的是 `bookHash`，且 `books`/`files` 的关联键是 `book_hash`（PK 一半）。`books.meta_hash` 列存在（`schema.sql:7`）但仓内无代码维护它。**建议实现阶段确认**：若 OCR job 要 join 回 books/files，用 `book_hash` 更顺；若 PRD 的 `meta_hash` 有特定语义（如同一书不同格式共享的 hash）需另行核实其来源。草案按 PRD 命名 `meta_hash` 但存 `bookHash`。
- **扫描件判定逻辑不存在**：`upload.ts` 当前无 MIME/内容嗅探（`trigger-options.md:125`）。`needsOcr`/`isScanned` 的判定（客户端嗅探 vs worker 取对象后判定）需实现阶段定义；最小路径是服务端按 `.pdf` 后缀粗判、判定下沉 worker。
- **入队时机 vs 落桶时机**：入队在「返回预签名 URL 时」（字节未落桶）。需 worker `headObject` 重试或客户端 PUT 后回调确认（`trigger-options.md:88`）——本研究未覆盖确认机制。
- **`auth.uid()` 与 text user_id 类型不匹配**：service-role-only 栈里 RLS policy 不被求值，故无运行时报错；若未来恢复 authenticated JWT 路径，这些 policy 需重写为 text 比较（与 books/files 现状同一遗留，非本表新增问题）。
- **PostgREST `graphql_public` schema**：`PGRST_DB_SCHEMAS=public,graphql_public`，`ocr_jobs` 建在 `public` 即被暴露，无需额外配置。
- **worker 容器本身**（镜像、OCR 引擎、结果回写实现）不在本研究范围（`trigger-options.md:126`）。
