# Research: self-host Supabase 栈的服务端触发能力（为扫描件 PDF OCR 选触发机制）

- **Query**: 自建 Supabase 栈支持哪些服务端异步处理/触发能力？给上传到 readest-files 桶的扫描件 PDF 触发服务端 OCR worker，选哪种触发机制最省改造、最稳？
- **Scope**: mixed（仓库实际编排为主 + 必要的 Supabase/MinIO 通用知识）
- **Date**: 2026-06-15

## Findings

### 1. `docker/compose.yaml` 实际包含哪些组件（逐个列 + 是否启用）

来源：`docker/compose.yaml`、`docker/README.md`、`docker/volumes/api/kong.yml`、`docker/volumes/db/init/schema.sql`。

| 组件 / 服务名                             | 是否在编排里          | 镜像 / 端口                                      | 定位                                                                                        |
| ----------------------------------------- | --------------------- | ------------------------------------------------ | ------------------------------------------------------------------------------------------- |
| `db` (`supabase-db`)                      | ✅ 启用               | `supabase/postgres:15.8.1.085`                   | `compose.yaml:4-43`                                                                         |
| `kong` (`supabase-kong`)                  | ✅ 启用               | `kong:2.8.1`，宿主 `${KONG_HTTP_PORT}:8000`      | `compose.yaml:45-60`                                                                        |
| `auth` (`supabase-auth` / GoTrue)         | ✅ 启用               | `supabase/gotrue:v2.185.0`                       | `compose.yaml:62-88`                                                                        |
| `rest` (`supabase-rest` / PostgREST)      | ✅ 启用               | `postgrest/postgrest:v14.3`                      | `compose.yaml:90-102`                                                                       |
| `minio` (`readest-minio`)                 | ✅ 启用               | `minio/minio`，宿主 `9000`(S3) + `9001`(console) | `compose.yaml:104-121`                                                                      |
| `minio-setup`                             | ✅ 启用（一次性建桶） | `minio/mc`，`mc mb readest-files`                | `compose.yaml:123-132`                                                                      |
| `client` (`readest-client`)               | ✅ 启用               | 本仓 Dockerfile，宿主 `3000`                     | `compose.yaml:134-173`                                                                      |
| **storage-api**                           | ❌ 不存在             | —                                                | 编排里没有该服务；Kong 也没有 `/storage/v1` 路由（`kong.yml` 只有 `auth-v1*` 和 `rest-v1`） |
| **postgres-meta**                         | ❌ 不存在             | —                                                | —                                                                                           |
| **edge-functions (deno relay)**           | ❌ 不存在             | —                                                | Kong 无 `/functions/v1` 路由                                                                |
| **realtime**                              | ❌ 不存在             | —                                                | —                                                                                           |
| **logflare / analytics / vector**         | ❌ 不存在             | —                                                | —                                                                                           |
| **studio / imgproxy / supavisor(pooler)** | ❌ 不存在             | —                                                | —                                                                                           |
| **pg_net 扩展**                           | ❌ 未启用             | —                                                | 见下方「DB 扩展」                                                                           |
| **pg_cron 扩展**                          | ❌ 未启用             | —                                                | 见下方「DB 扩展」                                                                           |

结论：这是一套**极简自建 Supabase**——只有 Postgres + Kong + GoTrue(auth) + PostgREST(rest)，对象存储用**独立 MinIO**（不是 supabase storage-api）。`docker/README.md:5-13` 的 Stack 表与此完全一致。

#### DB 扩展实际启用情况

- 唯一被显式启用的扩展是 `pgcrypto`：`docker/volumes/db/migrations/008_replica_keys_rpcs.sql:10`（`CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions`）。
- 整个 `docker/volumes/db/`（init + 12 个 migration）**没有任何** `pg_net` / `pg_cron` / `pgmq` / `supabase_functions` / `http_post` / `cron.schedule` / `net.http_post`（已 grep 全目录，仅 008 命中 pgcrypto）。
- `compose.yaml:38-43` 的 db `command` 用 `config_file=/etc/postgresql/postgresql.conf`，且**没有**把自定义 `postgresql.conf` 挂进容器（`docker/volumes/db/` 只有 jwt.sql / roles.sql / init/schema.sql / migrations/\*）。即 `shared_preload_libraries` 用镜像默认值。
- 通用知识（需注意）：`supabase/postgres` 镜像**自带编译好**的 `pg_net`、`pg_cron`、`pgsodium`、`vault`、`pg_graphql` 等扩展二进制，且其打包的默认 `postgresql.conf` 里 `shared_preload_libraries` 通常含 `pg_cron`、`pg_net`。但本仓没挂自定义 conf，也没在任何脚本里 `CREATE EXTENSION pg_net/pg_cron`——所以二者目前**处于「镜像内可用但未启用」状态**，要用得自己 `CREATE EXTENSION`（pg_cron 还需确认 preload 生效 + cron.database_name 指向本库）。这条镜像默认值未在本仓配置中固化，部署前应实测 `SELECT * FROM pg_available_extensions WHERE name IN ('pg_net','pg_cron');` 确认。

#### 对象存储 = MinIO 直连，不是 storage-api

- 应用通过 AWS S3 SDK 直接打 MinIO：`apps/readest-app/src/utils/s3.ts:1-24`（`S3Client`，`forcePathStyle: true`，`endpoint = S3_ENDPOINT`）。
- 客户端代码里**没有任何** `supabase.storage` / `.storage.from(...)` 调用（已 grep `src` 全目录无命中）。
- 桶名 `readest-files` 来自 `S3_BUCKET_NAME`：`docker/.env.example:47`、`docker/.env:35`；`minio-setup` 据此建桶（`compose.yaml:131`）。
- ⚠️ 关键推论：因为没有 storage-api，**Supabase 的 Storage 上传事件 webhook（storage-api 的 object created 事件、`storage.objects` 表触发器）在这套编排里根本不存在**。`storage` schema / `storage.objects` 表也不在 `schema.sql` 里。

### 2. 现有上传链路（应用层触发点已经现成）

来源：`apps/readest-app/src/pages/api/storage/upload.ts`、`src/libs/storage.ts`、`src/utils/object.ts`。

实际上传时序：

1. 客户端调 `POST {API_BASE}/storage/upload`：`src/libs/storage.ts:15`（端点定义）、`:50` / `:94`（`fetchWithAuth` 发起）。
2. 服务端 handler `src/pages/api/storage/upload.ts`：
   - 校验用户/token（`:15-18`）；
   - 算 `fileKey = ${userNo}/${fileName}`（`:54`）；
   - 用 service-role 客户端 `getSupabaseAdmin()` **往 `public.files` 表 insert 一行**（`:74-90`），含 `file_key` / `file_size` / `book_hash` / `replica_kind` / `replica_id` / `user_id`；
   - 生成 MinIO 预签名 PUT URL 返回（`getUploadSignedUrl`，`:93`）。
3. 客户端拿 `uploadUrl` 后**直接 PUT 到 MinIO**：`src/libs/storage.ts:66`（web）/ `:68`（tauri，`PUT`）。文件字节不经过 Next 服务端。

含义：

- 服务端在「文件实际落桶之前」就已经知道这次上传（已 insert `files` 行）。这是**最自然的应用层入队点**。
- `public.files` 表定义在 `docker/volumes/db/init/schema.sql:83-105`（`file_key` 唯一、`user_id`/`book_hash` 等、带 RLS）。可在此加列/或新建 `ocr_jobs` 表承载任务状态。

### 3. 现有异步任务 / 队列 / webhook / cron 先例

已搜 `apps/readest-app/src`、`docker`、`infra`、`ops` 全量关键字 `queue|cron|webhook|enqueue|pg_net|pg_cron|net.http_post|worker`：

- **后端没有任何队列 / cron / webhook 先例**。无 BullMQ、无 worker 容器、无 pg_cron 调度、无 Database Webhook。
- 唯一叫 worker 的是**前端 Web Worker**：`apps/readest-app/src/workers/txt-converter.worker.ts`（浏览器内 TXT 转换，与服务端异步无关）。
- 其它编排文件：
  - `infra/admin/docker-compose.yml`（管理端 readest-admin，独立栈，含其自己的 db，与用户端 readest-files 无关）。
  - `docker-compose.frontend.yml`（仓库根，前端 dev 容器编排）。
  - `ops/flake.nix` / `ops/flake.lock`（Nix 开发环境，非运行时编排）。
- 即：要做服务端 OCR，**没有可直接复用的异步基础设施**，需从零加一个触发链路 + worker 容器。

### 4. 在这套实际编排下「最省改造、最稳」的触发方案（2-3 种）

> 评估前提：storage-api / edge-functions / realtime 都不在编排里，pg_net/pg_cron 未启用。下面按「改造量 + 稳定性」排序。

#### 方案 A（首选，最省改造）：应用层在 `/storage/upload` 显式入队

- **怎么做**：在 `src/pages/api/storage/upload.ts` insert `files` 行之后（约 `:88` 附近），当 `fileName` 是 PDF（且/或带 `temp=false`、命中扫描件判定）时，往一张新表 `public.ocr_jobs`（status=`pending`、file_key、user_id、bucket）写一行；或直接 HTTP 调用 OCR worker 容器的 `/enqueue`。OCR worker 是新增容器，用 service-role 凭证读 MinIO 对象、跑 OCR、回写结果。
- **新增组件 / 配置**：① 一张 `ocr_jobs` 表（新 migration，挂到 `compose.yaml` db volumes 列表，编号接 `013_...`，参照 `:14-25` 的挂载约定）；② 一个新 OCR worker 服务加进 `compose.yaml`（能访问 `minio:9000` 内网 + service-role key）；③ worker 轮询 `ocr_jobs`（PostgREST `/rest/v1/ocr_jobs` 或直连 PG）或被 upload 路由直接 HTTP 触发。
- **复杂度**：低。复用现有 `getSupabaseAdmin()`、现有上传链路、现有 S3 SDK 凭证模式（`s3.ts`）。
- **运维成本**：低。不依赖 pg_net/pg_cron/storage-api，全部是已在用的能力。
- **稳定性**：高。触发点在「服务端已确认上传意图」处，且不引入任何未启用的 DB 扩展。
- **唯一注意点**：入队发生在「拿到预签名 URL 时」，而非「字节真正落桶后」。需让 worker 在取对象前对 MinIO 做 `headObject`（`s3.ts:81-88` 已有）确认对象就绪 + 重试，或让客户端 PUT 成功后再回调一个「确认」接口置 job 为 ready。

#### 方案 B（事件驱动，贴近「落桶后触发」语义）：MinIO Bucket Notification → worker webhook

- **怎么做**：给 MinIO `readest-files` 桶配 bucket notification（事件 `s3:ObjectCreated:*`，可加前缀/后缀过滤 `.pdf`），target 指向 OCR worker 的 HTTP 端点（MinIO 的 webhook notification target）。MinIO 在对象 PUT 完成后推事件，worker 收到后拉对象跑 OCR。
- **通用知识**：MinIO **原生支持 bucket event notifications**，target 类型含 Webhook / Kafka / AMQP / Redis / NATS / PostgreSQL 等；webhook target 通过环境变量 `MINIO_NOTIFY_WEBHOOK_ENABLE_<ID>` / `MINIO_NOTIFY_WEBHOOK_ENDPOINT_<ID>` 配置，再用 `mc event add` 把桶事件绑到该 target。本仓目前**没有**任何 `MINIO_NOTIFY_*` 配置（已 grep `docker/` 无命中），需新增。
- **新增组件 / 配置**：① `minio` 服务加 `MINIO_NOTIFY_WEBHOOK_*` 环境变量（`compose.yaml:111-114` environment 块）；② 在 `minio-setup`（`compose.yaml:123-132`）追加 `mc event add myminio/${S3_BUCKET_NAME} arn:minio:sqs::OCR:webhook --event put --suffix .pdf`；③ 新增 OCR worker 容器暴露 webhook 端点。
- **复杂度**：中。要正确编排 MinIO 重启加载 notify 配置 + setup 容器绑事件的时序。
- **运维成本**：中。事件投递「at-least-once 且可能丢/重试」，worker 需幂等；MinIO 重启 / worker 不在线时事件可能丢（取决于 target 配置），通常需配合一张状态表兜底补偿。
- **稳定性**：中高。语义最准（落桶后才触发），但比方案 A 多一个外部投递依赖。
- **可与 A 组合**：A 的 `ocr_jobs` 表 + B 的事件触发 = 既有状态表兜底又有实时触发。

#### 方案 C（DB 驱动）：启用 pg_net + `public.files` 触发器 / 或 pg_cron 轮询

- **怎么做（C1 触发器+pg_net）**：`CREATE EXTENSION pg_net`；给 `public.files` 加 AFTER INSERT 触发器，对 PDF 行用 `net.http_post(...)` 调 OCR worker。**（C2 pg_cron 轮询）**：`CREATE EXTENSION pg_cron`；`cron.schedule` 每 N 秒扫 `files`/`ocr_jobs` 里 status=pending 的 PDF 行投递给 worker。
- **新增组件 / 配置**：① 在 db 启用扩展（需新增 migration + 很可能要**挂自定义 `postgresql.conf` 把 `pg_cron`/`pg_net` 加进 `shared_preload_libraries`** 并设 `cron.database_name`，当前 `compose.yaml:38-43` 没挂 conf）；② 触发器 / cron 任务 SQL；③ OCR worker 容器。
- **复杂度**：中高。pg_cron 必须 preload，意味着要改 db 启动配置（当前未挂 conf，属于动编排核心的改动）；pg_net 是异步队列表 + 后台 worker，错误可观测性差。
- **运维成本**：中高。扩展启用 + preload 配置是「动数据库内核配置」级别的改动，回滚成本高于应用层；pg_net 的失败/超时排查比应用层日志难。
- **稳定性**：中。触发器在事务内排队（pg_net 实际是写队列表异步发），但本仓这两个扩展都「未经验证启用」，首次落地有未知风险。
- **何时才考虑**：当希望「DB 作为唯一事实源、触发逻辑下沉到数据库」时；在本仓现状下不如 A 省事。

#### 不可行 / 不适用

- **Supabase Storage 上传事件 webhook**：❌ 编排里**没有 storage-api**、没有 `storage` schema、Kong 没有 `/storage/v1` 路由，应用也不用 `supabase.storage`。要走这条得先把整套 storage-api + 其 Postgres schema 引入编排，改造量远大于 A/B。
- **Supabase Edge Functions (deno)**：❌ 编排里没有 functions/deno 服务，Kong 无 `/functions/v1` 路由。要用得新增 deno-relay + functions 镜像，不如直接做一个 OCR worker 容器。
- **Database Webhooks（supabase_functions schema）**：❌ Supabase 的 Database Webhook 底层就是 `supabase_functions` schema + pg_net 触发器，本仓 `supabase_functions` schema 不存在、pg_net 未启用 → 等价于方案 C 的前置工作，无现成捷径。

### 推荐落地组合

- **首选 A**（应用层在 `upload.ts` 入队 + `ocr_jobs` 表 + worker 轮询/直调），改造面最小、全部复用现有能力、零新扩展依赖。
- 若需要「严格落桶后才触发 + 实时性」，再叠加 **B（MinIO bucket notification webhook）**，用 A 的状态表做幂等兜底。
- C（pg_net/pg_cron）仅在确实要把触发逻辑下沉数据库时考虑，且需先动 db 启动配置，优先级最低。

## Caveats / Not Found

- `supabase/postgres` 镜像默认 `shared_preload_libraries` 是否已含 `pg_cron`/`pg_net` 属通用知识，**本仓未固化该配置**；落地方案 C 前必须在实例上实测 `SELECT name, installed_version FROM pg_available_extensions WHERE name IN ('pg_net','pg_cron','pgmq');` 与 `SHOW shared_preload_libraries;` 确认。
- MinIO bucket notification 的具体环境变量名/`mc event` 语法属通用知识（基于 MinIO 文档），本仓尚无任何 `MINIO_NOTIFY_*` 先例，方案 B 落地时以当前 MinIO 镜像版本文档为准。
- 「扫描件 PDF」的判定逻辑（是否纯图像、需 OCR）本研究未涉及——`upload.ts` 当前只看 `fileName`/`fileSize`，没有 MIME/内容嗅探；触发条件如何界定需在实现阶段定义。
- OCR worker 容器本身（镜像、OCR 引擎、结果回写格式）不在本次触发机制研究范围内。
