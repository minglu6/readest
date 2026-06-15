# Research: PR2 服务端 OCR worker — 落地点（docker 编排 / Python 先例 / 连 PG / 连 MinIO / OCR 实现 / 选型）

- **Query**: 为 PR2「服务端 OCR worker」做实现前研究：新建容器轮询 `ocr_jobs` 领 pending → 从 MinIO(`readest-files`) 取原扫描件 → `ocrmypdf`+`tesseract` 加隐藏文本层另存新文件 → 上传新文件到桶 → 更新 `ocr_jobs(done/failed)`
- **Scope**: mixed（仓库实际编排 file:line 为主 + ocrmypdf/Python 客户端通用知识）
- **Date**: 2026-06-15
- **前置已读**：`prd.md`（Decisions 1-8）、`research/trigger-options.md`、`research/pr1-db-landing.md`、`research/sync-mechanism.md`
- **PR1 已落地（git `53152e01`）**：`ocr_jobs` 表 migration + dormant 入队都已合并到 `dev`。本研究以**已落地的真实代码/DDL 为准**（与 pr1-db-landing.md 草案有差异，见 §3.1）。

---

## TL;DR（PR2 worker 最关键的 8 条）

1. **放哪**：worker 服务**直接加进 `docker/compose.yaml`**（与 db/kong/minio/client 同栈同网络同 `.env`），不要独立 compose。理由：worker 要走 compose 默认 bridge 网络用服务名 `db:5432` / `minio:9000` 内网直连，独立 compose 跨网络反而要绕宿主 IP（见 §1）。
2. **Dockerfile 模式**：仓库 3 个 Dockerfile 全是 **Node(根/admin) 或 Rust(qcms)**，**无 Python 服务先例**（§2）。worker 需新建一个 Python Dockerfile，**基础镜像直接用 `python:3.12-slim` + `apt-get install ocrmypdf tesseract-ocr tesseract-ocr-chi-sim tesseract-ocr-eng`**（Debian 仓库自带这些包，最省事、可控）。
3. **连 PG**：worker **直连 Postgres `db:5432`**（用 `POSTGRES_*` from `docker/.env`），**不经 Kong/PostgREST**。理由：worker 在 compose 内网，service_role 直连 PG 即 superuser/BYPASSRLS，比走 PostgREST + JWT 简单；且领任务要 `FOR UPDATE SKIP LOCKED`，PostgREST 表达不了行锁（§3）。
4. **领任务幂等 SQL**：`UPDATE ... SET status='processing', attempts=attempts+1 WHERE id IN (SELECT id FROM ocr_jobs WHERE status='pending' ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT 1) RETURNING *;`（单条原子领取 + 防多 worker 抢同一行，§3.3）。
5. **连 MinIO**：worker 用 **boto3 / S3 SDK**（与 `src/utils/s3.ts` 同款 `forcePathStyle`），endpoint=`http://minio:9000`（内网），凭据=`MINIO_ROOT_USER`/`MINIO_ROOT_PASSWORD`（`docker/.env:45-46`），桶=`readest-files`（`S3_BUCKET_NAME`，`.env:47`）。§4。
6. **桶 key 规则**：源 key = `ocr_jobs.src_key`（worker 直接读这列，**不用自己拼**，upload.ts 已写好 `<userNo>/Readest/Books/<book_hash>/<hash>.<ext>`）。**新文件 key 由客户端转正时决定，不由 worker 决定**——见 §4.3 的关键澄清（PRD Decision 8 + DDL 的 `result_key`/`result_hash` 语义）。
7. **OCR 命令**：`ocrmypdf --skip-text -l chi_sim+eng --output-type pdf <in.pdf> <out.pdf>`。`--skip-text` 保证已有文本层的页不动；**ocrmypdf 天然不增删页、不改页码**（隐藏文本层叠加在原页上，§5）。
8. **选型推荐**：**裸 Python 轮询脚本**（boto3 + psycopg + subprocess 调 ocrmypdf CLI），不上 Celery/任务框架。理由：单表队列 + `SKIP LOCKED` 已够，无 broker 依赖、与现有极简 docker 栈最契合（§6 方案 A，推荐）。

---

## 1. docker 编排惯例 + worker 放哪 + Dockerfile 模式

### 1.1 `docker/compose.yaml` 现有服务定义风格（逐项 file:line）

栈名 `name: readest`（`docker/compose.yaml:1`）。7 个服务，统一风格：

| 服务              | 行号                | 风格要点                                                                                                                                                                                                                                                                                                  |
| ----------------- | ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `db`              | `compose.yaml:4-44` | `container_name`、`image: supabase/postgres:15.8.1.085`、`restart: unless-stopped`、大量 volume 挂载（init scripts + named volume `db-data`/`db-config`）、`environment` 全部 `${VAR}` 引用 `.env`、自定义 `command`                                                                                      |
| `kong`            | `:46-61`            | `ports: ["${KONG_HTTP_PORT}:8000/tcp"]`、volume `:ro`、env `${ANON_KEY}`/`${SERVICE_ROLE_KEY}`                                                                                                                                                                                                            |
| `auth`            | `:63-89`            | 纯 env 驱动；**连 PG 串范例**：`GOTRUE_DB_DATABASE_URL: postgres://supabase_auth_admin:${POSTGRES_PASSWORD}@db:${POSTGRES_PORT}/${POSTGRES_DB}`（`:72`）—— 注意用**服务名 `db`** 作 host                                                                                                                  |
| `rest`(PostgREST) | `:91-103`           | `PGRST_DB_URI: postgres://authenticator:${POSTGRES_PASSWORD}@db:${POSTGRES_PORT}/${POSTGRES_DB}`（`:96`）                                                                                                                                                                                                 |
| `minio`           | `:105-122`          | `ports: 9000/9001`、env `MINIO_ROOT_USER`/`MINIO_ROOT_PASSWORD`、`command: server --console-address ":9001" /data`、named volume `minio-data`、**healthcheck**（`mc ready local`，`:118-122`）                                                                                                            |
| `minio-setup`     | `:124-133`          | 一次性 job：`depends_on: minio: condition: service_healthy`（`:126-128`）、`entrypoint` 跑 `mc alias set` + `mc mb --ignore-existing myminio/${S3_BUCKET_NAME}`                                                                                                                                           |
| `client`          | `:135-174`          | `build.context: ..` + `target: production-stage`（多阶段，`:138-139`）、`build.args` 注入 `NEXT_PUBLIC_*`、`environment` 注入服务端密钥、**连 MinIO 范例**：`S3_ENDPOINT: http://${HOST_IP}:9000`（`:167`，注意 client 用 `HOST_IP` 而非服务名，见 §4.1 陷阱）、`depends_on: [kong, minio]`（`:172-174`） |

`volumes:` 顶层声明：`db-config` / `db-data` / `minio-data`（`:176-179`）。

**惯例小结**（worker 照抄这套）：

- 所有可变值从 `docker/.env` 经 `${VAR}` 注入，**不写死**。
- 内网服务间用**服务名**作 host（`db`、`minio`、`kong`）—— 同 compose 默认 bridge 网络可解析。
- 一次性/依赖服务用 `depends_on` + `condition: service_healthy`。
- 没有显式 `networks:` 块 → 用 compose **默认网络**（同一 `name: readest` project 下所有服务互通）。

### 1.2 worker 放 `docker/compose.yaml` 还是独立 compose？

**结论：放进 `docker/compose.yaml`**（追加一个 service）。依据：

- worker 要**直连 `db:5432` + `minio:9000` 内网**（§3、§4）。只有同 compose（同默认网络）才能用服务名解析。
- 独立 compose（如 `docker-compose.frontend.yml` 那样）**不共享网络** → 容器内 `db`/`minio` 不可解析，被迫走宿主 LAN IP（`docker-compose.frontend.yml:9-13` 正是这么绕的：用 `10.14.4.114:8000/9000`）。worker 是纯后端、与后端栈强耦合，没有「前端 dev 容器搬迁」那种独立诉求，**没必要绕 IP**。
- 现有后端栈（db/minio/postgrest）都在 `docker/compose.yaml`，worker 与它们同生命周期，放一起运维最简。

> 备选（不推荐）：若坚持隔离，可建 `docker/compose.worker.yaml` 并用 `--network` 加入 `readest_default` 外部网络。但这是额外复杂度，无收益。

### 1.3 仓库现有 Dockerfile 模式（可参考的）

全仓 Dockerfile（`find` 结果）：

| 文件                                                                                         | 语言/用途                                                                                                                  | 可借鉴点                                                                            |
| -------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| 根 `Dockerfile`                                                                              | Node 多阶段（`Dockerfile:1-41`）：`base`→`dependencies`→`development-stage`/`build`→`production-stage`                     | **多阶段命名 target** 写法；`ENTRYPOINT`/`EXPOSE` 风格                              |
| `apps/readest-admin/Dockerfile`                                                              | Node 单阶段 dev（`Dockerfile:5-20`）：`node:22-slim`、`ENTRYPOINT ["pnpm","exec","next","dev","-p","3001","-H","0.0.0.0"]` | **`-slim` 基础镜像 + 单阶段 + ENTRYPOINT 直跑** 最贴近 worker 需求                  |
| `packages/qcms/Dockerfile`                                                                   | **Rust**（`Dockerfile:1-17`）：`FROM rust:latest`、`cargo install wasm-pack`、`CMD /code/compile.sh`                       | 证明仓库**有非 Node 容器先例**（但是 Rust，不是 Python）；构建期跑命令的 `CMD` 风格 |
| `packages/tauri/.devcontainer/Dockerfile`、`packages/simplecc-wasm/.devcontainer/Dockerfile` | devcontainer（开发环境，非运行时）                                                                                         | 不相关                                                                              |

**对 worker 最贴近的范本 = `apps/readest-admin/Dockerfile`**（`-slim` 单阶段 + ENTRYPOINT 直跑长驻进程），把 Node 换成 Python 即可。

---

## 2. 有无 Python 服务先例 + 基础镜像建议

### 2.1 全仓 Python 现状（grep + find 结论）

- **qcms 是 Rust**（`packages/qcms/Dockerfile:1` `FROM rust:latest`、`Cargo.toml`/`Cargo.lock`/`src/*.rs`），**不是 Python**。
- 全仓 `*.py` 命中（`find` 去 node_modules/.git）只有 3 类，**没有一个是运行时服务/容器**：
  1. `.trellis/scripts/*.py`、`.claude/hooks/*.py`、`.codex/hooks/*.py` —— Trellis 工作流脚本（CLI/hook，非服务）。
  2. `packages/simplecc-wasm/OpenCC/**/*.py`、`packages/js-mdict/tests/convert.py` —— 第三方子模块/测试脚本。
  3. **`apps/readest-app/refer/pdf_outline/*.py`** —— **本任务参考代码**（PyMuPDF outline 工具，PRD Decision 5 / PR3 要用），见 §5.3。
- `requirements.txt`/`pyproject.toml` 命中全在 `OpenCC` 子模块内（第三方），**仓库自身无 Python 依赖声明**。
- **结论：worker 是仓库第一个 Python 运行时服务，无先例可抄，需从零建 Python 镜像 + 依赖声明（`requirements.txt`）。**

### 2.2 基础镜像建议（含 ocrmypdf + tesseract + chi_sim）

> 以下为 ocrmypdf/Debian 打包的**通用知识**（非仓库内已验证），落地时以镜像当时版本为准。

**推荐：`python:3.12-slim`（Debian 基底）+ apt 装 ocrmypdf 全家桶**。Debian/Ubuntu 官方仓库自带 `ocrmypdf`、`tesseract-ocr` 及各语言包（`tesseract-ocr-chi-sim`、`tesseract-ocr-eng`），一条 `apt-get` 装齐，与仓库 `node:22-slim`/`admin Dockerfile` 的 `-slim` 取向一致。草案见 §6.4。

关键 apt 包名（Debian bookworm）：

- `ocrmypdf` —— OCR 主程序（会拉起 `tesseract` + `ghostscript` + `pngquant`/`unpaper` 等依赖）。
- `tesseract-ocr` —— OCR 引擎本体。
- `tesseract-ocr-chi-sim` —— **简体中文语言包**（PRD 要求 `chi_sim`）。
- `tesseract-ocr-eng` —— 英文语言包（Debian 通常默认带，显式装更稳）。
- （PR3 目录解析需要）`pip install PyMuPDF`（导入名 `fitz`，`refer/pdf_outline` 依赖，§5.3）。

**备选：官方 `jbarlow83/ocrmypdf` 镜像**（ocrmypdf 作者维护，预装 ocrmypdf + tesseract）。优点：开箱即用、版本搭配经过验证；缺点：① 默认 ENTRYPOINT 是 ocrmypdf CLI，要跑自定义 Python 轮询脚本需覆盖 ENTRYPOINT；② **语言包未必全带 chi_sim**，仍可能要再 `apt-get install tesseract-ocr-chi-sim`；③ 与仓库现有 `-slim`+Node 风格不一致，多引一个上游基底。**在「要长驻轮询 + 装 PyMuPDF + 装 chi_sim」的组合下，自建 `python:3.12-slim` 反而更可控**。

> ⚠ 镜像体积/构建时间：tesseract + ghostscript + 中文语言包会让镜像到数百 MB 级。可接受（worker 非频繁重建）。如需瘦身另议（非本研究范围）。

---

## 3. 连 PG：直连 Postgres vs 经 Kong/PostgREST + 凭据来源 + 幂等领取 SQL

### 3.1 ocr_jobs 真实 DDL（PR1 已落地，worker 的契约）

**以 `docker/volumes/db/migrations/013_add_ocr_jobs.sql` 为准**（已 grep 实际文件，与 pr1-db-landing.md 草案有差异）：

```sql
-- docker/volumes/db/migrations/013_add_ocr_jobs.sql:25-50
CREATE TABLE IF NOT EXISTS public.ocr_jobs (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  user_id text NOT NULL,
  book_hash text NOT NULL,        -- 原扫描件文件 hash（= files/books 的 book_hash）
  src_key text NOT NULL,          -- 源对象 key = upload.ts 的 `${userNo}/${fileName}`
  status text NOT NULL DEFAULT 'pending',
  attempts integer NOT NULL DEFAULT 0,
  result_key text NULL,           -- worker 成功后回写
  result_hash text NULL,          -- worker 成功后回写
  has_toc boolean NULL,           -- worker 成功后回写（nullable，非 default false）
  error text NULL,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT ocr_jobs_pkey PRIMARY KEY (id),
  CONSTRAINT ocr_jobs_status_check
    CHECK (status IN ('pending', 'processing', 'done', 'failed'))
);
```

**与 pr1-db-landing.md 草案的实际差异（重要，prevent drift）**：

- 字段名是 **`book_hash`**（不是草案的 `meta_hash`）—— 与 PRD Requirements「关联键用 `book_hash`」一致。
- **无 `UNIQUE (src_key)` 约束**（草案有）。→ worker/upload 不能依赖 DB 唯一约束去重；去重靠「同文件→同 book_hash」+ 应用层（PRD：`metaHash`/`book_hash` 天然去重）。
- 索引只有两条：`idx_ocr_jobs_status` (`status`)（`013:53-54`）、`idx_ocr_jobs_user_id_book_hash` (`user_id, book_hash`)（`013:56-57`）。**没有** `(status, created_at)` 复合索引（草案有）—— 领任务 `ORDER BY created_at` 时若量大可考虑加，但 MVP 量小够用。
- **RLS 只 `ENABLE`，无任何 POLICY**（`013:61`）—— 纯 default-deny；`GRANT ALL ON public.ocr_jobs TO service_role`（`013:63`）。**未** grant authenticated（草案给了）。
- `has_toc` 是 `boolean NULL`（草案是 `NOT NULL DEFAULT false`）。
- 末尾 `NOTIFY pgrst, 'reload schema';`（`013:68`）。

`compose.yaml` 挂载行已存在：`:26`（`113-013_add_ocr_jobs.sql`）—— PR1 已加，worker PR 不用再动。

### 3.2 worker 用什么连 ocr_jobs：直连 PG（推荐）vs PostgREST

**推荐：直连 Postgres `db:5432`，不经 Kong/PostgREST。**

| 维度           | 直连 PG（推荐）                                                                                                                           | 经 PostgREST(`rest:3000` 内网 / Kong `:8000`)                                                                   |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| 连接串         | `postgres://postgres:${POSTGRES_PASSWORD}@db:${POSTGRES_PORT}/${POSTGRES_DB}`（照抄 `auth`/`rest` 服务的串模式，`compose.yaml:72`/`:96`） | `http://kong:8000/rest/v1/ocr_jobs` + header `Authorization: Bearer <SERVICE_ROLE_KEY>` + `apikey`              |
| 权限           | service_role 直连 = superuser/BYPASSRLS（`postgres` 超级用户也行）                                                                        | service_role JWT bypass RLS（pr1-db-landing.md §2.2 已述）                                                      |
| **行锁领任务** | ✅ 支持 `FOR UPDATE SKIP LOCKED`（多 worker 安全）                                                                                        | ❌ PostgREST **无法表达行锁**；只能 `PATCH ?status=eq.pending`，多 worker 竞态需靠乐观更新 + 校验 affected rows |
| 依赖           | 只依赖 db（worker 本就要连 db）                                                                                                           | 多依赖 kong/rest 两跳                                                                                           |
| schema cache   | 无关（PG 不缓存表定义，pr1-db-landing.md §3.2）                                                                                           | 需 PostgREST 已 reload（013 末尾已 NOTIFY）                                                                     |

→ **领任务要原子行锁，PostgREST 表达不了，直连 PG 是唯一干净选择。** Python 用 `psycopg`（v3）或 `psycopg2`。

### 3.3 凭据来源（`docker/.env` file:line）

worker 需在 `compose.yaml` 新服务的 `environment` 注入（照 `auth`/`rest` 范式）：

| worker 用途                             | env 变量                                           | `docker/.env` 行 | `docker/.env.example` 行                        | 值                                            |
| --------------------------------------- | -------------------------------------------------- | ---------------- | ----------------------------------------------- | --------------------------------------------- |
| PG host                                 | （服务名）`db`                                     | —                | `POSTGRES_HOST=db`（`.env:7`/`.env.example:7`） | `db`（compose 内网）                          |
| PG 端口                                 | `POSTGRES_PORT`                                    | `.env:5`         | `.env.example:9`                                | `5432`                                        |
| PG 库                                   | `POSTGRES_DB`                                      | `.env:6`         | `.env.example:9`                                | `postgres`                                    |
| PG 密码                                 | `POSTGRES_PASSWORD`                                | `.env:3`         | `.env.example:5-6`                              | （强密码，已设）                              |
| PG 超级用户                             | `postgres`（supabase/postgres 镜像默认超级用户名） | —                | —                                               | 用户名 `postgres`，密码用 `POSTGRES_PASSWORD` |
| service_role（若改走 PostgREST 才需要） | `SERVICE_ROLE_KEY`                                 | `.env:9`         | `.env.example:18`（注入名见下）                 | JWT                                           |

> ⚠ `SERVICE_ROLE_KEY`（`.env`）在注入 `client` 服务时被改名为 `SUPABASE_SERVICE_ROLE_KEY`（`compose.yaml:166`，`getSupabaseAdmin()` 读这个，`supabaseAdmin.ts:26`）。worker 若直连 PG 不需要它；若走 PostgREST 才需要，注入名随意（worker 自己读）。
> ⚠ 直连 PG 时建议用 PG 超级用户 `postgres`（镜像默认，密码 `POSTGRES_PASSWORD`）或 `authenticator`/`service_role` 角色。最简：`postgres` 超级用户。`auth` 服务用的是专用角色 `supabase_auth_admin`（`compose.yaml:72`），worker 没有专用角色，用 `postgres` 超级用户即可（service-role-only 栈、内网、运维信任边界内）。

### 3.4 幂等领取任务 SQL（推荐模式）

**单条原子领取（多 worker 安全，推荐）**：

```sql
-- 一次领一条 pending，置 processing 并 +attempts，原子返回该行
UPDATE public.ocr_jobs
SET status = 'processing',
    attempts = attempts + 1,
    updated_at = now()
WHERE id = (
  SELECT id FROM public.ocr_jobs
  WHERE status = 'pending'
  ORDER BY created_at
  FOR UPDATE SKIP LOCKED      -- 关键：跳过被其它 worker 锁住的行，零竞态
  LIMIT 1
)
RETURNING *;
```

- `FOR UPDATE SKIP LOCKED`：多 worker / 多 poll 循环并发时，各自领到不同行，**不重复处理、不阻塞**。这是 Postgres 做轻量队列的标准模式。
- `attempts = attempts + 1` 在领取时自增：天然计数重试次数，配合 PRD「默认重试 3 次」。
- 处理完回写两种终态：
  ```sql
  -- 成功
  UPDATE public.ocr_jobs
  SET status='done', result_key=$1, result_hash=$2, has_toc=$3, error=NULL, updated_at=now()
  WHERE id=$4;
  -- 失败（未达上限 → 退回 pending 等重试；达上限 → failed 终态）
  UPDATE public.ocr_jobs
  SET status = CASE WHEN attempts >= 3 THEN 'failed' ELSE 'pending' END,
      error = $1, updated_at = now()
  WHERE id = $2;
  ```
- **卡死任务回收**（worker 崩溃留下的 `processing`）：可加一条扫描 `WHERE status='processing' AND updated_at < now() - interval '15 min'` 退回 `pending`（PRD Open Question 3「单任务超时」具体值实现阶段定）。
- 索引：`idx_ocr_jobs_status` (`013:53`) 支撑 `WHERE status='pending'`；`ORDER BY created_at` 无对应索引（量大可加 `(status, created_at)`，MVP 够用）。

---

## 4. 连 MinIO：凭据 / endpoint / key 规则 / 新文件 hash 与 key

### 4.1 凭据与 endpoint（`docker/.env` + s3.ts file:line）

worker 用 S3 SDK（boto3）连 MinIO，参数对应 `src/utils/s3.ts:11-24` 的 `S3Client` 配置：

| s3.ts 配置                            | worker(boto3) 对应                              | env 变量                                       | 值（worker 视角）                                    | 来源行         |
| ------------------------------------- | ----------------------------------------------- | ---------------------------------------------- | ---------------------------------------------------- | -------------- |
| `forcePathStyle: true`（`s3.ts:17`）  | `config=Config(s3={'addressing_style':'path'})` | —                                              | 必须 path-style（MinIO）                             | `s3.ts:17`     |
| `endpoint: S3_ENDPOINT`（`s3.ts:19`） | `endpoint_url`                                  | `S3_ENDPOINT`                                  | **`http://minio:9000`**（worker 在内网，用服务名！） | `s3.ts:11`     |
| `region: S3_REGION`（`s3.ts:18`）     | `region_name`                                   | `S3_REGION`                                    | `us-east-1`（client 用此值，`compose.yaml:168`）     | `s3.ts:12`     |
| `accessKeyId`（`s3.ts:21`）           | `aws_access_key_id`                             | `S3_ACCESS_KEY_ID` ← `MINIO_ROOT_USER`         | `minioadmin`（`.env:45`）                            | `s3.ts:13`     |
| `secretAccessKey`（`s3.ts:22`）       | `aws_secret_access_key`                         | `S3_SECRET_ACCESS_KEY` ← `MINIO_ROOT_PASSWORD` | （强密码，`.env:46`）                                | `s3.ts:14`     |
| 桶名                                  | `Bucket=`                                       | `S3_BUCKET_NAME`                               | **`readest-files`**（`.env:47`/`.env.example:47`）   | `object.ts:31` |

> ⚠ **endpoint 陷阱**：`client` 服务注入的是 `S3_ENDPOINT: http://${HOST_IP}:9000`（`compose.yaml:167`，`HOST_IP=localhost`/LAN IP）—— 因为 client 容器要给**浏览器**发预签名 URL，浏览器在宿主机访问。**worker 不同**：worker 自己直接读写对象（不发浏览器），且在 compose 内网 → 必须用**服务名 `http://minio:9000`**（minio 服务无自定义网络别名，服务名即 `minio`，`compose.yaml:106` container_name 是 `readest-minio` 但 compose 服务名是 `minio`）。
> client 注入映射见 `compose.yaml:167-171`：`S3_ENDPOINT`/`S3_REGION`/`S3_BUCKET_NAME`/`S3_ACCESS_KEY_ID: ${MINIO_ROOT_USER}`/`S3_SECRET_ACCESS_KEY: ${MINIO_ROOT_PASSWORD}` —— worker 照抄这套映射，**只把 endpoint 换成 `http://minio:9000`**。

**worker 取/传文件的操作对应**（S3 SDK 通用，对照 s3.ts）：

- 取源文件：`GetObject(Bucket, Key=src_key)` → 落临时文件（对照 `s3.ts:39-48` 的 GetObjectCommand）。
- 确认就绪：`HeadObject(Bucket, Key=src_key)`（对照 `s3.ts:81-88`；PRD Decision 2 + trigger-options.md:88：入队先于落桶，worker 取前需 head 确认 + 重试退避）。
- 传新文件：`PutObject(Bucket, Key=result_key, Body=...)`（对照 `s3.ts:58-62`）。worker 直接 PutObject，**不需要预签名**（预签名是给浏览器的，worker 有凭据直传）。

### 4.2 桶内 key 规则（sync-mechanism.md 已述，复述锚点）

- 源对象 key = `ocr_jobs.src_key`（`013:31`）= upload.ts 的 `${ctx.userNo}/${fileName}`（`upload.ts:65`），其中 `fileName` 已含 `Readest/Books/<hash>/...` 前缀（sync-mechanism.md Q1）。
- 完整形态（**s3 模式**，本部署 `NEXT_PUBLIC_OBJECT_STORAGE_TYPE: s3`，`compose.yaml:145`）：
  ```
  <userNo>/Readest/Books/<book_hash>/<book_hash>.<ext>
  ```
  （s3 模式文件名也是 hash：`getRemoteBookFilename` 的 s3 分支 `${hash}/${hash}.${ext}`，`utils/book.ts:23-24`；r2 模式才是 `<hash>/<safe-title>.<ext>`，`:22`）。
- **worker 直接用 `src_key` 列即可取源文件，无需自己拼 key。**

### 4.3 ⚠ 新文件 hash 怎么算、新 key 谁拼 —— 关键澄清（PRD Decision 8 重置了职责）

> **这是 PR2 最容易踩错的点。** pr1-db-landing.md 草案曾设想 worker 算新 hash、拼新 key、回写 `result_key`/`result_hash`。但 **PRD Decision 4/8 的最终契约不同**：

PRD Decision 8（`prd.md:20`）明确：

- **worker 不写 `books`/`configs`/`notes`，只更新 `ocr_jobs` + 上传新文件。**
- **客户端轮询 `ocr_jobs` 领 `done` 后，以新文件 hash 首次 create book 入库。**

PRD Decision 4（`prd.md:14-16`）：

- worker OCR 产出新文件 → **上传新 key** → 置 `done`，记 `{新文件 key/hash, hasToc}`。
- 客户端轮询到 `done` → **下载新文件 → 以新文件自身 hash 正式入库**。

**两个矛盾点需实现阶段拍板（本研究给出分析 + 推荐，不替 PR2 拍死）**：

**矛盾 1：新文件 hash 用什么算法？**

- 客户端 book.hash = `partialMD5(file)`（`bookService.ts:320` → `src/utils/md5.ts:11-30`）。`partialMD5` **不是全文件 MD5**：它只采样**特定偏移的若干 1KB 块**（`md5.ts:16` 循环 `i=-1..10`，`start=min(size, 1024<<(2i))`，每块读 `size=1024` 字节，`md5.ts:11-27`）。
- ⚠ **OCR 在文件中叠加隐藏文本层会改变 PDF 字节布局** → partialMD5 采样到的块大概率变 → **新文件 partialMD5 ≠ 原 book_hash**（sync-mechanism.md Caveat 已存疑，此处确认：OCR 输出是重写后的 PDF，采样块必变）。这正是 PRD 想要的（新文件 = 新 hash = 新 book 身份，Decision 4「新文件直接以自身 hash 作 book 身份」）。
- **谁算 hash？** 既然客户端「下载新文件后以新文件自身 hash 入库」（Decision 4），**客户端下载后会用同一套 `partialMD5` 重算**——这是权威值。那么 **worker 回写的 `result_hash` 要么 (a) worker 用 Python 复刻 `partialMD5` 算法预填（让客户端可校验/省一次重算），要么 (b) worker 不算 hash、`result_hash` 留空，纯靠客户端下载后算**。
- **推荐 (a) worker 用 Python 复刻 `partialMD5`**：算法简单（采样块 + md5，§见下伪代码），复刻成本低；好处是 `ocr_jobs.result_hash` 自带新身份、客户端可直接信任/校验、且新 key 能在 worker 侧就拼好（key 含 hash，见矛盾 2）。复刻必须**逐字节对齐** `md5.ts:11-30`（同样的 `step=1024`/`size=1024`/`i=-1..10`/`<<(2i)` 偏移），否则客户端重算对不上。

  Python 复刻 partialMD5（对照 `src/utils/md5.ts:11-30`）：

  ```python
  import hashlib
  def partial_md5(path: str) -> str:
      step = 1024; size = 1024
      h = hashlib.md5()
      filesize = os.path.getsize(path)
      with open(path, 'rb') as f:
          for i in range(-1, 11):            # i = -1..10（含 10），对应 md5.ts:16
              start = min(filesize, step << (2 * i))   # md5.ts:18
              end = min(start + size, filesize)        # md5.ts:19
              if start >= filesize:                    # md5.ts:21
                  break
              f.seek(start)
              h.update(f.read(end - start))            # md5.ts:23-26
      return h.hexdigest()                              # md5.ts:29
  ```

  > ⚠ JS `1024 << (2*i)` 当 `i=-1` 时是 `1024 << -2`。**JS 的 `<<` 把负位移按 mod 32 处理**（`<< -2` ≡ `<< 30`）→ `1024<<30` 远超文件大小 → `start=min(size, 巨大)=size` → `start>=size` → break/skip。Python 不允许负位移会抛错。**复刻时 `i=-1` 这步要特判**（按 JS 实际语义：`i=-1` 时 `start=filesize` → 直接 break）。这是复刻最易错处，须单测对齐 JS 输出。

**矛盾 2：新 key 怎么拼？**

- 新 key 必须含新 hash（key 规则三位一体，sync-mechanism.md TL;DR 1-2）。s3 模式：`<userNo>/Readest/Books/<new_hash>/<new_hash>.pdf`。
- 若 worker 算了 `result_hash`（推荐 a）→ worker 可直接拼 `result_key = <userNo>/Readest/Books/<result_hash>/<result_hash>.pdf` 并 PutObject 到该 key、回写两列。客户端拿 `result_key` 直接下载、`result_hash` 直接作 book.hash（与下载后重算一致即可）。
- 若 worker 不算 hash（b）→ worker 只能传到一个**临时/中转 key**（如 `<userNo>/Readest/Books/<orig_hash>/ocr_result.pdf`），客户端下载后算出真 hash，再决定正式 key（甚至客户端自己走 uploadBook 重新落到 `<new_hash>` key）。这样 **worker 传的 key 不是最终 key**，多一次客户端搬运/重传，更绕。

> **本研究推荐组合**：worker 复刻 `partialMD5` → 算 `result_hash` → 拼最终 `result_key`（含 hash）→ PutObject 到该 key → 回写 `result_key`/`result_hash`/`has_toc`/`status=done`。客户端下载 `result_key`、用同算法校验 `result_hash`、以该 hash create book。**这条最省客户端搬运、key 一次到位。** 但「客户端下载后是否还需重新 uploadBook 把文件登记到自己的 `files` 表」是客户端 PR 的事（worker 传的对象客户端能否直接当已上传文件用，取决于 `files` 行登记 —— 见 §4.4 遗留）。

### 4.4 ⚠ 遗留：worker 上传的新对象，`files` 表行谁建？

- 现有上传链路：对象落桶 + `files` 表 insert 是 upload.ts 一起做的（`upload.ts:85-101`）。**worker 直接 PutObject 不经 upload.ts → 不会有 `files` 行**。
- 客户端「以新 hash 入库」时若要让该文件可被 `/api/storage/download` 找到，需有 `files` 行（download.ts `processFileKeys` 按 `file_key`/`book_hash` 查 `files`，sync-mechanism.md Q5-E）。
- **两条出路（客户端 PR 决策，本研究标注）**：
  1. 客户端下载 worker 传的 `result_key` 对象到本地 → 走现有 `uploadBook`（`cloudService.ts:144`）以新 hash **重新上传**（落自己的 key + 建 `files` 行）。worker 传的对象只是「中转产物」，客户端转正时重新登记。最贴现有链路、不动服务端。
  2. worker 直接把 `files` 行也 insert 了（它有 service_role 直连 PG）。但这违反 PRD Decision 8「worker 只更新 ocr_jobs + 上传新文件，不写其它表」的精神（`files` 不是 books/configs/notes，但仍是越界）。**不推荐**。
- → **推荐出路 1**：worker 产物为中转，客户端转正时按现有 uploadBook 重新登记。则矛盾 2 里 worker 拼的 `result_key` 可以是「中转 key」，客户端最终 key 由客户端 uploadBook 决定。这与 §4.3 推荐（worker 拼最终 key）略冲突 —— **二选一由 PR2/客户端 PR 统一拍板，本研究把两条路和取舍都摆出**。

---

## 5. OCR 实现（ocrmypdf 关键参数 / 页码不变 / 失败重试）

> ocrmypdf 行为为**通用知识**（官方文档/CLI），非仓库内已验证。落地以 worker 镜像内 `ocrmypdf --version` 文档为准。

### 5.1 核心命令与关键参数

```bash
ocrmypdf --skip-text -l chi_sim+eng --output-type pdf <input.pdf> <output.pdf>
```

| 参数                       | 作用                                                                    | 为何选它                                                                                                                                            |
| -------------------------- | ----------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `<input.pdf> <output.pdf>` | **两个位置参数 = 输入 + 输出，天然另存**（输出≠输入路径即不覆盖原文件） | PRD「另存新文件，不覆盖原文件」（`prd.md:36`/Decision 4）。worker 取源→临时 in→临时 out→上传 out                                                    |
| `-l chi_sim+eng`           | OCR 语言 = 简中 + 英文（`+` 连接多语言）                                | PRD Decision/Requirements 明确 `chi_sim` + `eng`（`prd.md:36`）                                                                                     |
| `--skip-text`              | **跳过已有文本的页**，只 OCR 纯图像页；输出保留原矢量/文本页不变        | PRD「已有文本层的 PDF 跳过 OCR」由客户端判定不入队（`prd.md:27`），但单本扫描件内若**部分页已有文本**，`--skip-text` 避免重复叠加。**最安全的默认** |
| `--output-type pdf`        | 输出标准 PDF（非 pdfa）。默认是 `pdfa`（PDF/A，会重写更多结构）         | 减少对原 PDF 结构的改动（PDF/A 转换更激进）。**若要存档合规可改 `pdfa`**，但 MVP 用 `pdf` 改动最小                                                  |

**`--skip-text` vs `--redo-ocr` vs `--force-ocr`（三选一，互斥）**：

| 选项                          | 行为                                                                                 | 适用                               | 风险                                                             |
| ----------------------------- | ------------------------------------------------------------------------------------ | ---------------------------------- | ---------------------------------------------------------------- |
| **`--skip-text`**（推荐默认） | 有文本的页**整页跳过**（不 OCR、原样保留）；纯图像页加文本层                         | 扫描件（PRD 主场景）；混合页时保守 | 若某页有「假文本」（如水印文字）会被误判为已有文本而跳过该页 OCR |
| `--redo-ocr`                  | 检测并**只替换之前 OCR 生成的文本层**，保留原生文本；对图像页 OCR                    | 之前 OCR 过、要重做的文件          | 比 skip-text 复杂，扫描件首次 OCR 用不上                         |
| `--force-ocr`                 | **强制 OCR 每一页**，把已有文本/矢量**栅格化后重新 OCR**（有损：原文本层被光栅替换） | 损坏/异常 PDF 兜底                 | **有损**：原矢量/文本变图片，质量下降、体积涨。**不作默认**      |

> 关于「页面与页码不变」（PRD 硬要求 `prd.md:36,49`）：**ocrmypdf 的设计就是在原页面上叠加不可见文本层（OCR text layer），不增删页、不重排、不改页码/页尺寸**（这是它区别于「重排版」工具的核心）。`--skip-text`/`--redo-ocr` 都保结构；**唯一会改变页面渲染外观的是 `--force-ocr`（栅格化）**，但即便 force-ocr **页数与页序仍不变**（只是每页变成图片+文本层）。→ 选 `--skip-text` 既保页码又保原页渲染。
> ⚠ **PR3 目录/封面会插页**：`refer/pdf_outline` 的 `insert_cover` 会在最前插一页 → 页码 +1，需 `shift_toc(toc, 1)`（§5.3）。**OCR 阶段（PR2）不插页**，页码与原扫描件一致；插页是 PR3 目录阶段的事，且 PRD Out-of-Scope 排除了「新增可见目录页」（`prd.md:89`）—— PR3 只插书签大纲（`set_pdf_toc` 不插页）+ 可选封面。PR2 worker **不碰 outline/封面**，纯 OCR。

### 5.2 失败 / 超时 / 重试（PRD：默认 3 次后 failed）

- **退出码**：ocrmypdf 用退出码表达结果（0=成功；非 0 各类错误，如已含文本且未给 skip/force、加密、损坏等）。worker `subprocess` 跑 CLI，按 returncode 分支。
- **超时**：OCR 是分钟级 CPU 密集（PRD Technical Approach `prd.md:68`「分钟级 CPU 密集」）。`subprocess.run(..., timeout=N)` 设单任务超时（PRD Open Question 3 具体值实现阶段定，如 600s）；超时 → 当作一次失败计入 `attempts`。
- **并发上限**：PRD `prd.md:68` 要「并发上限 + 单任务超时」。最简：worker 单进程串行领取（一次领 1 条，§3.4 LIMIT 1），天然并发=1；要并发则多 worker 实例 + `SKIP LOCKED` 自动分配。ocrmypdf 自身也吃多核（`--jobs N` 控制单任务内部并行）。
- **重试状态机**（PRD Decision 6 `prd.md:18`）：领取时 `attempts+1`；失败时 `attempts<3 → status='pending'`（等下轮重领）、`attempts>=3 → status='failed'` + `error`（终态）。客户端轮询到 `failed` → 降级原扫描件入库（PRD `prd.md:31`）。SQL 见 §3.4。
- **不丢书**（PRD Decision 6）：worker 失败不删源文件、不阻塞；最终 `failed` 由客户端降级用原扫描件入库。worker 职责仅到「标 failed」。
- **加密/损坏 PDF**（PRD Open Question 4 `prd.md:96`，非阻塞）：ocrmypdf 对加密 PDF 默认报错；可 `--invalidate-digital-signatures` / 先 `qpdf --decrypt`，但 MVP 可直接当失败 → 重试耗尽 → 降级。

### 5.3 目录/outline（PR3，本 PR2 不实现，仅标注衔接）

- PRD Decision 5 + PR3（`prd.md:17,132`）：印刷目录页解析 → 文章级 outline，复用 `apps/readest-app/refer/pdf_outline/pdf_outline.py`。
- 关键 API（`refer/pdf_outline/pdf_outline.py`）：`set_pdf_toc(pdf, toc, output_path)`（`:81-93`，写大纲书签，**不插页**）、`shift_toc(toc, by)`（`:96-98`，插封面后页码平移）、`verify_toc_alignment(pdf, checks)`（`:101-121`，抽查书签页码对准正文，PRD Acceptance 用它校验）。`insert_cover`（`:38-78`）会插页 → 用了才需 `shift_toc(+1)`。
- 依赖 `PyMuPDF`（`import fitz`，`pdf_outline.py:31`；`README.md:21` `pip install PyMuPDF`）。**worker 镜像顺手 `pip install PyMuPDF`**，为 PR3 备好（PR2 可不调用）。
- **本 PR2 worker 只做 OCR + 上传 + 状态机；outline 是 PR3**。`has_toc` 在 PR2 可恒为 `false`/`NULL`（DDL 允许 NULL，`013:39`）。

---

## 6. 选型方案（2-3 个 worker 实现 + 推荐）

### 6.1 方案 A（推荐）：裸 Python 轮询脚本

- **形态**：单个 Python 进程，`while True:` 轮询 → `psycopg` 跑 §3.4 的 `SKIP LOCKED` 领一条 → `boto3` GetObject 源文件到临时目录 → `subprocess` 调 `ocrmypdf` CLI → boto3 PutObject 新文件 → `psycopg` 回写状态 → `sleep(poll_interval)`。
- **依赖**：`boto3`（S3）+ `psycopg[binary]`（PG）+ 系统 `ocrmypdf`/`tesseract`（apt）。`requirements.txt` 3-4 行。
- **复杂度**：低。无 broker、无框架、无额外服务。约 150-250 行 Python。
- **运维**：低。`restart: unless-stopped` 兜底；多实例水平扩展靠 `SKIP LOCKED` 自动分活。日志走 stdout（compose logs）。
- **与现有 docker 栈契合度**：✅ 最高。栈本就极简（无消息队列/Redis/Celery broker），加一个 broker 等于背离 trigger-options.md 选定的「方案 A：不引入独立消息队列」。单表队列 + SKIP LOCKED 正是 PRD Decision 2 的精神（`prd.md:10`「不引入…独立消息队列」）。
- **缺点**：轮询有固定延迟（poll_interval，秒级，可接受——OCR 本就分钟级）；无现成 admin/重试 UI（PRD 也只要「失败可手动重试」，改 DB 行即可）。

### 6.2 方案 B：Python + 轻量任务库（如 RQ / arq + Redis，或 dramatiq）

- **形态**：引入 Redis 作 broker，upload.ts 入队改为往 Redis 推（或仍写 ocr_jobs + 一个 enqueuer 桥接），worker 用 RQ/arq 消费。
- **复杂度**：中。**多一个 Redis 服务** + broker 配置 + 入队/消费两端改造。
- **运维**：中。多一个有状态组件（Redis）要监控/持久化；与「`ocr_jobs` 表已是事实源」重复（两套队列状态要同步）。
- **契合度**：✗ 低。**直接违反 PRD Decision 2 / trigger-options.md 方案 A「不引入独立消息队列」**（`prd.md:10`、`trigger-options.md:118`）。栈里目前无 Redis，凭空加一个。
- **何时才值得**：任务量极大、要优先级队列/延迟队列/可视化 dashboard 时。**本场景（个人/小规模、分钟级任务）过度设计。**

### 6.3 方案 C：复用现有 Node/Next 服务端 + 子进程调 ocrmypdf

- **形态**：不新建容器，在现有 `client`(Next) 服务里加一个 API/定时器，`child_process` 调 ocrmypdf。
- **复杂度**：中。但要把 ocrmypdf/tesseract/chi_sim **装进 Node 镜像**（污染前端镜像、撑大体积），且 Next.js serverless/worker 模型不适合长驻 CPU 密集轮询（会阻塞、超时）。
- **运维**：✗ 差。OCR 分钟级 CPU 密集会拖垮 web 服务响应；与前端共命运（部署耦合）。
- **契合度**：✗ 低。PRD Decision 1（`prd.md:9`）已定「统一后端 worker」，PRD Technical Approach（`prd.md:68`）明确「Python 镜像」。**与 PRD 决策冲突，排除。**

### 6.4 推荐：方案 A + compose 服务草案 + Dockerfile 草案

**推荐方案 A（裸 Python 轮询脚本）**：改造最小、零新中间件、与极简 docker 栈和 PRD Decision 1/2 完全一致、`SKIP LOCKED` 已满足多 worker 并发与幂等。

**Dockerfile 草案**（`docker/ocr-worker/Dockerfile` 或 `apps/ocr-worker/Dockerfile`，参照 admin Dockerfile 的 `-slim` 单阶段 + ENTRYPOINT 风格）：

```dockerfile
# Python OCR worker. Polls public.ocr_jobs (Postgres) for pending scanned
# PDFs, OCRs via ocrmypdf+tesseract (chi_sim+eng), uploads the searchable
# copy back to MinIO (readest-files), flips the row done/failed.
# Repo has no prior Python service; base on python:slim + apt (Debian ships
# ocrmypdf/tesseract/chi_sim). PyMuPDF preinstalled for PR3 outline work.
FROM python:3.12-slim

RUN apt-get update && apt-get install -y --no-install-recommends \
      ocrmypdf \
      tesseract-ocr \
      tesseract-ocr-chi-sim \
      tesseract-ocr-eng \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt   # boto3, psycopg[binary], PyMuPDF
COPY worker.py .

ENTRYPOINT ["python", "-u", "worker.py"]
```

**compose 服务草案**（追加到 `docker/compose.yaml` services 末尾，照 `client`/`auth` 的 env 注入 + `depends_on` 风格）：

```yaml
ocr-worker:
  container_name: readest-ocr-worker
  build:
    context: .. # 视 worker 代码位置调整
    dockerfile: docker/ocr-worker/Dockerfile
  restart: unless-stopped
  environment:
    # 直连 Postgres（service-role-only 栈，内网用服务名 db）—— 见 §3
    POSTGRES_HOST: db
    POSTGRES_PORT: ${POSTGRES_PORT}
    POSTGRES_DB: ${POSTGRES_DB}
    POSTGRES_USER: postgres # 镜像默认超级用户
    POSTGRES_PASSWORD: ${POSTGRES_PASSWORD}
    # MinIO：worker 在内网 → endpoint 用服务名 minio:9000（≠ client 的 HOST_IP）—— 见 §4.1
    S3_ENDPOINT: http://minio:9000
    S3_REGION: us-east-1
    S3_BUCKET_NAME: ${S3_BUCKET_NAME}
    S3_ACCESS_KEY_ID: ${MINIO_ROOT_USER}
    S3_SECRET_ACCESS_KEY: ${MINIO_ROOT_PASSWORD}
    # worker 调参（PRD Open Question 3，默认值待定）
    OCR_POLL_INTERVAL_SEC: '5'
    OCR_MAX_ATTEMPTS: '3'
    OCR_JOB_TIMEOUT_SEC: '600'
    OCR_LANGS: 'chi_sim+eng'
  depends_on:
    db:
      condition: service_started # db 无 healthcheck，用 started（或给 db 加 healthcheck）
    minio:
      condition: service_healthy # minio 已有 healthcheck（compose.yaml:118-122）
```

> 注：`db` 服务当前**无 healthcheck**（`compose.yaml:4-44`），故 `depends_on: db` 只能 `service_started`；worker 启动后连不上 PG 要**自带重连重试**（轮询循环里 catch 连接异常退避）。给 db 加 healthcheck（`pg_isready`，如 admin compose `infra/admin/docker-compose.yml:18-24` 那样）可改用 `service_healthy`，更稳——属可选增强。

**轮询伪代码**（方案 A，落地骨架）：

```python
import os, time, tempfile, subprocess, hashlib
import boto3
from botocore.config import Config
import psycopg

BUCKET = os.environ["S3_BUCKET_NAME"]
LANGS = os.environ.get("OCR_LANGS", "chi_sim+eng")
MAX_ATTEMPTS = int(os.environ.get("OCR_MAX_ATTEMPTS", "3"))
POLL = int(os.environ.get("OCR_POLL_INTERVAL_SEC", "5"))
TIMEOUT = int(os.environ.get("OCR_JOB_TIMEOUT_SEC", "600"))

s3 = boto3.client(
    "s3",
    endpoint_url=os.environ["S3_ENDPOINT"],
    region_name=os.environ["S3_REGION"],
    aws_access_key_id=os.environ["S3_ACCESS_KEY_ID"],
    aws_secret_access_key=os.environ["S3_SECRET_ACCESS_KEY"],
    config=Config(s3={"addressing_style": "path"}),   # forcePathStyle，对照 s3.ts:17
)
DSN = (f"postgresql://{os.environ['POSTGRES_USER']}:{os.environ['POSTGRES_PASSWORD']}"
       f"@{os.environ['POSTGRES_HOST']}:{os.environ['POSTGRES_PORT']}/{os.environ['POSTGRES_DB']}")

CLAIM_SQL = """
UPDATE public.ocr_jobs SET status='processing', attempts=attempts+1, updated_at=now()
WHERE id = (SELECT id FROM public.ocr_jobs WHERE status='pending'
            ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT 1)
RETURNING id, user_id, book_hash, src_key, attempts;
"""

def object_ready(key):                      # 入队先于落桶 → 取前 head 确认（§4.1 / trigger-options.md:88）
    try:
        s3.head_object(Bucket=BUCKET, Key=key); return True
    except Exception:
        return False

def partial_md5(path):                       # 复刻 src/utils/md5.ts:11-30（i=-1 须特判，§4.3）
    step = size = 1024; h = hashlib.md5(); fsz = os.path.getsize(path)
    with open(path, "rb") as f:
        for i in range(-1, 11):
            start = fsz if i < 0 else min(fsz, step << (2 * i))   # i=-1: JS<<负 → 视作 ≥fsz → break
            if start >= fsz:
                if i < 0: continue          # i=-1 跳过；其余 break（对齐 md5.ts:21）
                break
            end = min(start + size, fsz); f.seek(start); h.update(f.read(end - start))
    return h.hexdigest()

def run_ocr(src, dst):                        # §5.1
    subprocess.run(
        ["ocrmypdf", "--skip-text", "-l", LANGS, "--output-type", "pdf", src, dst],
        check=True, timeout=TIMEOUT,
    )

while True:
    try:
        with psycopg.connect(DSN, autocommit=False) as conn, conn.cursor() as cur:
            cur.execute(CLAIM_SQL); row = cur.fetchone(); conn.commit()
            if not row:
                time.sleep(POLL); continue
            job_id, user_id, book_hash, src_key, attempts = row
            try:
                if not object_ready(src_key):     # 未落桶 → 退回 pending 等下轮
                    cur.execute("UPDATE public.ocr_jobs SET status='pending', updated_at=now() WHERE id=%s", (job_id,))
                    conn.commit(); time.sleep(POLL); continue
                with tempfile.TemporaryDirectory() as d:
                    src = f"{d}/in.pdf"; dst = f"{d}/out.pdf"
                    s3.download_file(BUCKET, src_key, src)
                    run_ocr(src, dst)
                    result_hash = partial_md5(dst)            # §4.3 推荐(a)
                    result_key = f"{user_id}/Readest/Books/{result_hash}/{result_hash}.pdf"  # s3 模式，§4.2
                    s3.upload_file(dst, BUCKET, result_key)
                    cur.execute(
                        "UPDATE public.ocr_jobs SET status='done', result_key=%s, result_hash=%s, "
                        "has_toc=false, error=NULL, updated_at=now() WHERE id=%s",
                        (result_key, result_hash, job_id))
                    conn.commit()
            except Exception as e:
                cur.execute(
                    "UPDATE public.ocr_jobs SET status=CASE WHEN attempts>=%s THEN 'failed' ELSE 'pending' END, "
                    "error=%s, updated_at=now() WHERE id=%s",
                    (MAX_ATTEMPTS, str(e)[:1000], job_id))
                conn.commit()
    except Exception:                          # 连接级异常 → 退避重连（db 无 healthcheck，§6.4 注）
        time.sleep(POLL)
```

> ⚠ 伪代码遗留（实现阶段定）：① `result_key`/`result_hash` 是否最终 key 取决于 §4.4「`files` 行谁建」的决策——若走「客户端转正时 uploadBook 重新登记」，worker 可传中转 key、`result_hash` 仍预填供客户端校验；② `partial_md5` 的 `i=-1` 特判须**单测对齐 JS 输出**（§4.3 警告），否则客户端重算对不上；③ 卡死 `processing` 回收（§3.4）未画入，可加独立扫描。

---

## 关键差异提醒（给实现 agent，防 context drift）

1. **ocr_jobs 真实列是 `book_hash` 不是 `meta_hash`**；**无 `UNIQUE(src_key)`**；RLS **无 policy 只 ENABLE**；`has_toc` 是 **NULL** 不是 default false。以 `docker/volumes/db/migrations/013_add_ocr_jobs.sql` 为准，**别信 pr1-db-landing.md 的草案 DDL**。
2. **worker endpoint 用 `http://minio:9000`（服务名）**，不是 client 的 `http://${HOST_IP}:9000`（那是给浏览器的，`compose.yaml:167`）。
3. **worker 直连 PG 不走 PostgREST**（要 `FOR UPDATE SKIP LOCKED`，PostgREST 表达不了）。
4. **新文件 hash/key 与 `files` 行登记的职责边界未拍死**（§4.3、§4.4）—— PRD Decision 8 让客户端负责入库，worker 只更新 ocr_jobs + 传对象。worker 是否预填 `result_hash`/拼最终 key、还是传中转 key 由客户端重传，是 PR2 + 客户端 PR 要统一的决策；本研究给了推荐（worker 复刻 partialMD5 预填）与取舍。
5. **PR2 worker 不做 outline/封面**（那是 PR3）；`has_toc` 可恒 false/NULL；但镜像顺手装 PyMuPDF 为 PR3 备好。

---

## Caveats / Not Found

- **ocrmypdf / tesseract / Debian apt 包名与 CLI 行为为通用知识**（基于官方文档），**非仓库内已验证**。落地以 worker 镜像内 `ocrmypdf --help` / `--version` 为准；Debian 各版本包名可能微调（如 `tesseract-ocr-chi-sim` 在某些源叫法）。外部 deep-research 因本线程无 WebSearch/exa 直连工具未能跑成，OCR 部分未做多源交叉核验——建议实现阶段在目标镜像内实跑一次小样验证 `--skip-text -l chi_sim+eng` 输出页数不变 + 文本可选中。
- **`partialMD5` 的 `i=-1` 负位移语义**（JS `1024<<-2` vs Python 报错）是复刻最大坑，§4.3 给了对齐方案但**必须单测对照 JS 实际输出**确认逐字节一致，否则客户端「下载后重算 hash」与 worker 预填值不符 → 入库身份错乱。
- **新文件 key / `files` 行登记的最终契约**（§4.3 矛盾 1/2、§4.4）本研究只能摆出两条路 + 推荐，**无法替 PR2/客户端 PR 拍死**——取决于客户端转正实现（是否 uploadBook 重传）。这是 PR2 与客户端 PR 的接缝，需两边对齐。
- **`db` 服务无 healthcheck**（`compose.yaml:4-44`）→ worker `depends_on` 只能 `service_started`，必须自带 PG 重连退避；给 db 加 `pg_isready` healthcheck 是可选增强（范本见 `infra/admin/docker-compose.yml:18-24`）。
- **worker 代码放哪**（`docker/ocr-worker/` vs `apps/ocr-worker/` vs 顶层 `services/`）本研究未定——仓库无 Python 服务先例可循，目录约定由实现阶段定（compose `build.context` 随之调整）。
- **并发上限 / 单任务超时 / 重试退避具体数值、卡死 processing 回收阈值**（PRD Open Question 3）均为实现阶段参数，本研究给了 env 占位与模式，未定死值。
