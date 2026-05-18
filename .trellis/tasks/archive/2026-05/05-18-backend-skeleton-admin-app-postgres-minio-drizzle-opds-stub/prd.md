# Backend Skeleton: Admin App + Postgres + MinIO + Drizzle + OPDS Stub

## Goal

把企业资料库后端从空白搭到「可演示端到端最小闭环」：上传一本 PDF → 元数据落库 → OPDS feed 返回这本书 → Readest 客户端能订阅到。**不接 SSO**（mock 用户），**不做 admin UI**（用 curl/Postman 演示），**不做转换 worker**。

目标是把 docker-compose / 数据库 schema / API 框架 / OPDS feed handler 这套地基立稳，**作为 P1/P2/P3 所有后续任务的底座**。

## What I already know

### 来自用户对齐

- 单人运维 → 方案要简单，能塞 docker-compose 就不拆服务
- 不复用 Supabase/R2（那是 Readest 个人书库的资产）；新后端**完全独立** Postgres + MinIO
- 保密资料 → MinIO 内网部署、文件 URL 不直接暴露
- 后续 P1/P2/P3 都依赖这套骨架

### 来自代码勘察

- pnpm workspace 已配置 `apps/*` → 新建 `apps/readest-admin` 符合现有约定
- Readest 客户端 OPDS 实现在 `apps/readest-app/src/services/opds/`，用 `packages/foliate-js/opds.js` 解析
- foliate-js 同时支持 OPDS 1.x（`application/atom+xml`）和 OPDS 2.0（`application/opds+json`）
- 仓库无顶层 docker-compose，无强制约定

## Assumptions (validated during brainstorm)

- **App 形态**：Next.js 14+ App Router 单一 fullstack（admin UI + REST + OPDS feed handler 一锅炖）—— 单人运维最轻
- **OPDS 版本**：2.0 JSON（TypeScript 友好、易写易测）
- **docker-compose 位置**：`infra/admin/docker-compose.yml`
- **文件上传通道**：Next.js API 中转（MVP 简单优先）
- **mock 鉴权**：`X-Mock-User: <userCode>` HTTP header
- **DB schema 范围**：待 brainstorm 决定（见 Open Questions）

## Open Questions

（全部已收敛，详见 Decision 一节）

## Requirements (evolving)

### MVP 必做

- `apps/readest-admin` Next.js 14+ App Router 应用骨架
- `infra/admin/docker-compose.yml` 启动 Postgres + MinIO
- Drizzle schema：`books` / `book_metadata` / `audit_log` / `conversion_jobs` 四表一次到位（**Q1=B**）；后两张表 P0-2 不写业务代码，仅建表
- 单 MinIO bucket `readest-admin`，按前缀分目录（**Q2=A**）：
  - `books/raw/<hash>.pdf` 原版书文件
  - `books/epub/<hash>.epub` 转换版（P3 用，P0-2 不写）
  - `covers/<book-id>.jpg` 封面
- API endpoints：
  - `POST /api/admin/books` 上传 PDF（multipart），hash 去重，存 MinIO，落 `books` + `book_metadata`
  - `GET /api/admin/books` 列书（验证用）
  - `GET /opds/v1/feed` 返回 OPDS 2.0 JSON feed，**按 mock 用户 secrecy_level / departments 过滤**（**Q3=B**）
  - `GET /opds/v1/books/{id}/file` 文件下载（鉴权 + 校验可见性 + presigned 短链 redirect 或服务端 stream）
- mock 鉴权中间件：HTTP header `X-Mock-User: <userCode>`，查 `MOCK_USERS` 表拿角色/部门/secrecy 上限；不存在的 userCode → 401
- mock 用户表 hardcode 在 `src/libs/auth.ts`：
  ```ts
  const MOCK_USERS = {
    admin: { roles: ['SUPER_ADMIN'], departments: ['*'], maxSecrecy: 3 },
    alice: { roles: ['NORMAL_USER'], departments: ['HR'], maxSecrecy: 1 },
    bob: { roles: ['NORMAL_USER'], departments: ['ENG'], maxSecrecy: 2 },
  };
  ```
- 过滤逻辑封装为 `filterBooksForUser(user, query)`，P1 接入 IAM 只需替换 `getUserPermissions(userCode)`，过滤函数零改动
- 端到端测试脚本：`curl -X POST` 上传 → `curl /opds/v1/feed` 验证不同 mock user 看到的书数量符合预期

### MVP 不做

- 真实 iSungrow SSO 接入（P0-1）
- Admin Web UI（P1-3）
- 转换 worker（P3-1）
- 客户端改造（P2-1/P2-2）
- 资料关联 iSungrow 业务流程 deep link（P4-1）
- DRM / 水印 / 防截图（P4-2）
- 完整的 audit / 转换状态查询（依赖 P1/P3）

## Acceptance Criteria (evolving)

- [ ] `docker compose -f infra/admin/docker-compose.yml up -d` 启动 Postgres + MinIO + 自动建 `readest-admin` bucket
- [ ] `pnpm --filter @readest/readest-admin dev` 启动 admin 服务（默认端口 3001 避开 readest-app）
- [ ] `pnpm --filter @readest/readest-admin db:migrate` 跑通 Drizzle migration，4 张表全建好
- [ ] **上传去重**：同一文件（同 hash）二次上传返回已有 book id，不重复存
- [ ] **鉴权**：缺 `X-Mock-User` header → 401；未知 userCode → 401
- [ ] **过滤**：3 本书分别设 secrecy_level 0/1/2 + 不同部门后：
  - `X-Mock-User: admin` 看到 3 本
  - `X-Mock-User: alice` (HR, maxSecrecy=1) 看到 secrecy≤1 且 dept=HR/\* 的书
  - `X-Mock-User: bob` (ENG, maxSecrecy=2) 看到 secrecy≤2 且 dept=ENG/\* 的书
- [ ] `GET /opds/v1/feed` 返回符合 OPDS 2.0 spec 的 JSON
- [ ] OPDS feed 中的 acquisition link 能下载到原 PDF 文件（鉴权校验后）
- [ ] 空 feed（没有任何可见书）→ `publications: []`，HTTP 200
- [ ] Readest 客户端订阅 `http://localhost:3001/opds/v1/feed`（custom header `X-Mock-User: admin`）能拉到这本书的条目
- [ ] 单元测试：OPDS serializer + `filterBooksForUser`（3 种用户视角）
- [ ] 集成测试：upload → list → feed 全链路一遍
- [ ] `pnpm lint` / `pnpm test` 在新 app 上全绿

## Definition of Done

- Tests added (unit on OPDS serializer + 1 integration test覆盖 upload→list→feed 全链路)
- `pnpm lint` / typecheck CI 绿
- README in `apps/readest-admin/` 说明 dev / migrate / 端到端测试步骤
- docker-compose 文档简短说明（启动 / 数据卷位置 / 默认密码）
- 已在本机跑通完整端到端

## Out of Scope (explicit)

参见上面 "MVP 不做" 清单。

## Technical Approach

### 技术栈

| 层             | 选型                                                          |
| -------------- | ------------------------------------------------------------- |
| App 框架       | Next.js 14+ App Router（fullstack）                           |
| ORM            | Drizzle ORM + drizzle-kit                                     |
| 数据库         | Postgres 16（docker）                                         |
| 对象存储       | MinIO 最新（docker，S3 兼容）                                 |
| S3 client      | `@aws-sdk/client-s3` + `@aws-sdk/s3-request-presigner`        |
| 上传 multipart | Next.js Route Handler 原生 `req.formData()`                   |
| OPDS 序列化    | 自写（基于 spec.js 写一个 minimal serializer，OPDS 2.0 JSON） |
| 测试           | vitest + supertest 风格的 fetch 测试                          |
| 包管理         | pnpm（同 monorepo）                                           |

### 目录结构

```
apps/readest-admin/
  README.md
  package.json (name: @readest/readest-admin)
  next.config.mjs
  tsconfig.json
  drizzle.config.ts
  src/
    app/
      api/admin/books/route.ts       # POST upload, GET list
      api/admin/books/[id]/route.ts  # GET one, DELETE (MVP 可选)
      opds/v1/feed/route.ts          # OPDS 2.0 JSON feed
      opds/v1/books/[id]/file/route.ts  # acquisition handler
    db/
      schema.ts                       # Drizzle table defs
      client.ts                       # connection pool
      migrations/                     # generated
    libs/
      storage.ts                      # MinIO client
      opds.ts                         # OPDS 2.0 serializer
      auth.ts                         # mock auth middleware
    types/
infra/admin/
  docker-compose.yml
  .env.example
  README.md
```

### Drizzle schema（Q1 = 选项 B，四表一次建好）

```ts
// books: 1 row = 1 unique book file (识别用 hash)
export const books = pgTable('books', {
  id: uuid('id').primaryKey().defaultRandom(),
  hash: text('hash').notNull().unique(),
  format: text('format').notNull(), // 'PDF' | 'EPUB' | ...
  title: text('title').notNull(),
  author: text('author'),
  fileKey: text('file_key').notNull(), // MinIO object key, e.g. books/raw/<hash>.pdf
  fileSize: integer('file_size').notNull(),
  coverKey: text('cover_key'), // covers/<book-id>.jpg
  uploadedAt: timestamp('uploaded_at').defaultNow().notNull(),
});

// book_metadata: 1:1 with books, 包含分类/可见性/保密级别等
export const bookMetadata = pgTable('book_metadata', {
  bookId: uuid('book_id')
    .primaryKey()
    .references(() => books.id, { onDelete: 'cascade' }),
  category: text('category'), // 刊物/读物/报告
  departments: text('departments').array(), // 允许部门列表（'*' = 全公司）
  secrecyLevel: integer('secrecy_level').notNull().default(0), // 0..3
  requiredRoles: text('required_roles').array(),
  description: text('description'),
  publishedAt: timestamp('published_at'),
});

// audit_log: P0-2 仅建表不写业务，P1 接入审计上报
export const auditLog = pgTable('audit_log', {
  id: uuid('id').primaryKey().defaultRandom(),
  userCode: text('user_code').notNull(),
  bookId: uuid('book_id').references(() => books.id, { onDelete: 'set null' }),
  action: text('action').notNull(), // 'view' | 'download' | 'upload' | 'delete' | ...
  details: jsonb('details'), // 自由字段：ip / progress / etc.
  ts: timestamp('ts').defaultNow().notNull(),
});

// conversion_jobs: P0-2 仅建表不写业务，P3 接入 worker 队列
export const conversionJobs = pgTable('conversion_jobs', {
  id: uuid('id').primaryKey().defaultRandom(),
  bookId: uuid('book_id')
    .notNull()
    .references(() => books.id, { onDelete: 'cascade' }),
  targetFormat: text('target_format').notNull(), // 'EPUB'
  status: text('status').notNull().default('pending'), // pending | running | done | failed
  workerLog: text('worker_log'),
  startedAt: timestamp('started_at'),
  finishedAt: timestamp('finished_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// book_versions（双格式并存）—— 推迟到 P3 接入转换 worker 时再加，那时字段细节才能确定
```

### MinIO bucket 结构（Q2 = 选项 A，单 bucket + 前缀）

```
readest-admin/                # 唯一 bucket
  books/raw/<hash>.pdf        # 上传的原始文件
  books/epub/<hash>.epub      # P3 转换 worker 输出，P0-2 不写
  covers/<book-id>.jpg        # 封面
```

bucket 全私有；下载走 `/opds/v1/books/{id}/file` 服务端中转或返回 presigned 短链（5min TTL）。

### 鉴权 & 可见性过滤（Q3 = 选项 B，mock 期就过滤）

```ts
// src/libs/auth.ts
export type UserPermissions = {
  userCode: string;
  roles: string[];
  departments: string[]; // ['*'] = 全公司
  maxSecrecy: 0 | 1 | 2 | 3;
};

const MOCK_USERS: Record<string, UserPermissions> = {
  admin: { userCode: 'admin', roles: ['SUPER_ADMIN'], departments: ['*'], maxSecrecy: 3 },
  alice: { userCode: 'alice', roles: ['NORMAL_USER'], departments: ['HR'], maxSecrecy: 1 },
  bob: { userCode: 'bob', roles: ['NORMAL_USER'], departments: ['ENG'], maxSecrecy: 2 },
};

// P1 SSO 接入时只替换这一个函数
export async function getUserPermissions(userCode: string): Promise<UserPermissions | null> {
  return MOCK_USERS[userCode] ?? null;
}

// 过滤逻辑骨架（P1 零改动复用）
export function filterBooksForUser(
  user: UserPermissions,
  books: BookWithMetadata[],
): BookWithMetadata[] {
  return books.filter((b) => {
    if (b.metadata.secrecyLevel > user.maxSecrecy) return false;
    const allowedDepts = b.metadata.departments ?? [];
    if (allowedDepts.length === 0) return true; // 未设部门限制 = 公开
    if (allowedDepts.includes('*')) return true;
    if (user.departments.includes('*')) return true;
    return user.departments.some((d) => allowedDepts.includes(d));
  });
}
```

### OPDS 2.0 Feed 形态（最小）

```json
{
  "metadata": {
    "title": "Sungrow 企业资料库",
    "modified": "2026-05-18T07:30:00Z"
  },
  "links": [{ "rel": "self", "href": "/opds/v1/feed", "type": "application/opds+json" }],
  "publications": [
    {
      "metadata": {
        "title": "...",
        "author": "...",
        "identifier": "<book.id>"
      },
      "links": [
        {
          "rel": "http://opds-spec.org/acquisition",
          "href": "/opds/v1/books/<id>/file",
          "type": "application/pdf"
        }
      ]
    }
  ]
}
```

### OPDS 2.0 Feed 形态（最小）

```json
{
  "metadata": {
    "title": "Sungrow 企业资料库",
    "modified": "2026-05-18T07:30:00Z"
  },
  "links": [{ "rel": "self", "href": "/opds/v1/feed", "type": "application/opds+json" }],
  "publications": [
    {
      "metadata": {
        "title": "...",
        "author": "...",
        "identifier": "<book.id>"
      },
      "links": [
        {
          "rel": "http://opds-spec.org/acquisition",
          "href": "/opds/v1/books/<id>/file",
          "type": "application/pdf"
        }
      ]
    }
  ]
}
```

## Decision (ADR-lite)

**Context**：P0-2 是后端骨架，所有 P1/P2/P3 后续任务的底座。schema、存储、鉴权三处决策一旦定下，后面改起来代价高，必须在骨架阶段对齐。

**Decisions**：

| 决策点              | 选择                                                                                          | 理由                                                                                                |
| ------------------- | --------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| App 形态            | Next.js 14+ App Router（fullstack）                                                           | 单人运维，一套代码搞定 UI + API + OPDS feed；跟 Readest 同栈，types 可共享                          |
| OPDS 版本           | OPDS 2.0 JSON                                                                                 | foliate-js 客户端已支持；TypeScript 友好；spec 更简洁                                               |
| Q1 数据库 schema    | **四表一次到位**（books / book_metadata / audit_log / conversion_jobs），后两张 P0-2 不写业务 | 单人运维最怕频繁 migration；两张未来必用的表形态确定，提前建好                                      |
| Q2 MinIO 拓扑       | **单 bucket + 前缀目录**                                                                      | 保密资料无 public 场景，多 bucket 的 policy 粒度优势用不上；单人运维心智负担最低                    |
| Q3 mock 期过滤      | **mock 期就写过滤骨架**，3 个 hardcode 用户验证                                               | 过滤是产品核心功能，MVP 不验证 = 等于没做核心闭环；P1 接 IAM 时只换 `getUserPermissions()` 一个函数 |
| docker-compose 位置 | `infra/admin/docker-compose.yml`                                                              | 为未来其他基础设施服务留出 `infra/*` 目录约定                                                       |
| 上传通道            | Next.js API 中转（非 presigned 直传）                                                         | MVP 简单优先，单人易调试；P1 admin UI 接入时再评估是否切换 presigned                                |
| 默认 admin 端口     | `3001`                                                                                        | 避开 readest-app 的 `8081/3000`                                                                     |

**Consequences**：

- ✅ P1 接入 IAM 只动 `getUserPermissions()` + 鉴权 middleware，过滤逻辑零改动
- ✅ P3 接入转换 worker 时 `conversion_jobs` 表已就位，无需 schema migration
- ✅ P2 客户端改造时 OPDS feed 已经按权限过滤，端到端体验直接可演示
- ⚠️ MVP 工作量略大于"最薄骨架"，但增量可控（~50 行额外代码）
- ⚠️ `book_versions` 推迟到 P3，那时若需多版本（PDF + EPUB 并存）会加一张表 + 一次 migration —— 已接受

## Research References

（本任务无需 trellis-research 子代理研究；OPDS 2.0 spec 与 Drizzle/MinIO 都是成熟约定，相关 spec 链接见 Technical Notes）

## Technical Notes

- OPDS 2.0 spec: https://drafts.opds.io/opds-2.0
- foliate-js OPDS 解析入口：`packages/foliate-js/opds.js` （Readest 客户端依赖）
- Readest 客户端 OPDS 订阅入口：`apps/readest-app/src/services/opds/feedChecker.ts` 用 `getFeed()` + `fetchWithAuth`
- 现有 pnpm workspaces 配置：`pnpm-workspace.yaml` 已含 `apps/*`，新 app 无需改 workspace 配置
- 已确认：`apps/readest-app` 用 Supabase + R2 是用户书库专用，**不复用**到 admin 后端
