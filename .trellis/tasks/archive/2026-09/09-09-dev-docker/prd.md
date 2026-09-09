# 切换 dev 并重新 Docker 构建

## Goal

在 `dev` 分支上同步 submodule，按方案 A 重新构建并启动 Readest Docker 自托管栈（保留数据卷与 `.env`）。

## What I already know

* 仓库当前已在 `dev`，与 `origin/dev` 同步
* HEAD：`a5c1321d feat(ocr): PR3 印刷目录页解析…`
* 用户选择方案 **A**：同步 submodule → `docker compose build client` → `up -d`（保留数据卷）
* `packages/foliate-js` 检出与 HEAD 记录不一致，重建前需 `git submodule update --init --recursive`
* `docker/.env` 已存在并复用
* 构建依赖：`Dockerfile` production-stage；关键子模块含 `foliate-js`、`tauri-plugin-turso`

## Decisions

1. 重建强度 = A（普通 build + up -d，不清卷）
2. 不切换分支（已在 `dev`）

## Acceptance Criteria

* [x] 关键 submodule 尽量与 `dev` 对齐（见 Technical Notes：`foliate-js` 远端缺 commit）
* [x] `readest-client` 镜像基于当前工作树构建成功（`a474b0afb0ea`）
* [x] compose 栈 Up；`http://127.0.0.1:3000` 返回 200

## Notes / Issues

* `dev` 记录的 `packages/foliate-js@9345adc` 在 `github.com/readest/foliate-js` 远端不存在；构建使用当前可用的 `a7ecb05`（与 `origin/main` 一致）
* 工作树因此仍显示 `M packages/foliate-js`

## Out of Scope

* 不修改业务代码
* 不 `--no-cache`
* 不 `compose down -v`

## Technical Notes

* 操作目录：`docker/`
* 参考：`docker/README.md`、`Dockerfile`、`docker/compose.yaml`
