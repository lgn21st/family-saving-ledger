# 数据库与运维

本文是 schema、开发库、production 和相关脚本的唯一操作说明。
环境见 [开发与验证](development.md)。账本不变量与 RPC 列表见
[账本规则](ledger-model.md)。

## 环境

| 名称 | 是什么 | 怎么连 |
| --- | --- | --- |
| 开发库 | 远程 Docker 上的精简 Supabase（Postgres / GoTrue / Kong / PostgREST） | Tailscale MagicDNS；主机来自 `.env.local` 的 `VITE_SUPABASE_URL` |
| production | 已 link 的云端 Supabase 项目 | `supabase db push --remote`；IPv4-only 用 Session Pooler |

Supabase CLI 3 的数据库命令默认指向本地栈。开发库脚本使用 `--remote=<数据库 URL>`，
由 `scripts/lib/dev-db.sh` 在运行时用 MagicDNS 主机名替换 loopback，密码来自
`supabase status`。

操作前核对当前目录、目标环境、已 link 项目、`.env.local` 的 MagicDNS URL 和服务状态；
启动 Supabase 或清镜像前核对 Docker context `remote`。
不要在日志或提交中暴露数据库密码、PIN、密钥或数据 dump；临时连接凭证不写文件。

## 命令与脚本

| 入口 | 作用 |
| --- | --- |
| `pnpm run db:start` | 在 Docker context `remote` 上启动精简栈 |
| `pnpm run db:migrate` | 开发库增量 migration |
| `pnpm run db:lint` | 开发库 schema lint |
| `pnpm run test:db` | 开发库上回滚式业务风险和 API 权限测试 |
| `scripts/sync-production-to-dev.sh` | 用 production 业务数据覆盖开发库 |
| `scripts/cleanup-remote-supabase-images.sh` | 删除开发机上未被容器引用的 Supabase 镜像 |

## Schema

`supabase/migrations/*.sql` 是唯一事实源，只加 forward-only migration。
不要另写 `schema.sql`。控制台临时修复必须补 migration。

`supabase/seed.sql` 只用于可丢弃的开发数据。不要对 production 或有真实数据的开发库
`db reset`。

## 开发库

```bash
pnpm run db:start      # 容器未运行时
pnpm run db:migrate
pnpm run test:db
pnpm run db:lint
```

有待执行的开发库迁移时，在终端核对目标并确认。回滚测试使用 `--yes` 执行预定的测试 SQL。

## production

始终先 dry-run，核对目标和待执行的迁移。若设置了 `SUPABASE_PROJECT_ID`，
裸 `--remote` 会使用它选择项目。

```bash
supabase db push --dry-run --remote
supabase db push --remote
```

直连项目 endpoint 通常要 IPv6。IPv4-only 从 Dashboard → Connect 复制 Session Pooler
URL（端口 `5432`），用完即弃，不要保存或提交：

```bash
supabase db push --dry-run --remote='<SESSION_POOLER_URL>'
supabase db push --remote='<SESSION_POOLER_URL>'
```

## Production 数据 → 开发库

```bash
./scripts/sync-production-to-dev.sh
```

同步前先将 production 迁移到当前版本。脚本按当前仓库记录的项目 ref 导出并校验
production 五张业务表，然后启动精简栈并迁移开发库。覆盖前必须输入 `SYNC dev`，
开发库原有业务数据会被替换且不会自动备份。
清空、COPY 导入和账本校验在开发库容器的同一个事务中执行，任何一步失败都会回滚该事务。

恢复或迁移后核对预期行数并验证账本不变量。

生产导出保存在 gitignore 目录，含 PIN 和账本，不能提交或公开：

```text
.local-backups/production-sync/production-YYYYMMDDTHHMMSSZ/
├── public-data.sql
└── public-data.sql.sha256
```

不要使用 `supabase stop --no-backup` 或 `docker system prune --volumes`。

## API 权限

`20260726165000_restore_api_privileges.sql` 恢复 API 对象权限；后续替换 RPC 签名的迁移
必须同时维护授权（例如交易请求 ID 迁移）。
`run_monthly_interest()` 与 `run_monthly_interest_impl()` 不允许
`anon` / `authenticated` 执行，由 postgres cron / `service_role` 结算。
`supabase/tests/api_privileges.sql` 验证角色权限。
