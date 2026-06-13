# 管理端（readest-admin）dev 模式镜像。
# 该 app 无 workspace 内部依赖（纯外部包），可脱离 monorepo 独立构建。
# dev 模式：NEXT_PUBLIC_* 与服务端变量都在运行时读取，host 地址由 compose 覆盖，
# 无需 build-time 注入，与宿主机 `pnpm dev` 行为一致。
FROM node:22-slim AS base
ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"
RUN corepack enable && corepack prepare pnpm@10.29.3 --activate
WORKDIR /app

# 先装依赖（脱离 monorepo，按本目录 package.json 解析）
COPY package.json ./
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm install --no-frozen-lockfile

# 再拷贝源码（含 .env / .env.local，dev 运行时读取）
COPY . .

EXPOSE 3001
# 绑 0.0.0.0 才能让宿主端口映射收到流量；-p 3001 与 SSO redirect_uri 锁定的端口一致
ENTRYPOINT ["pnpm", "exec", "next", "dev", "-p", "3001", "-H", "0.0.0.0"]
