# 数据库与运维

[项目首页](../README.md) · [开发环境](development.md) · [家长资金操作](parent-guide.md) · [账本规则](ledger-model.md)

| 任务 | 入口 |
| --- | --- |
| 启动与测试 | [开发库](#开发库) |
| 上线 | [生产库迁移](#生产库迁移) · [投资发布与恢复](#投资发布与恢复) |
| 恢复本地副本 | [生产数据同步到开发库](#生产数据同步到开发库) |
| 排查生产故障 | [投资运行检查](#投资运行检查) · [外部通知](#外部通知) |
| 清理账户 | [永久删除单个账户](#永久删除单个账户) |

## 环境

| 名称 | 是什么 | 怎么连 |
| --- | --- | --- |
| 开发库 | 本机 Docker 上的精简 Supabase（Postgres / GoTrue / Kong / PostgREST） | API 默认 `127.0.0.1:54321`，Postgres 默认 `127.0.0.1:54322` |
| production | 已 link 的云端 Supabase 项目 | `supabase db push --remote`，IPv4-only 用 Session Pooler |

Supabase CLI 3 的数据库命令默认指向本地栈。操作前核对当前目录、Docker endpoint、
`.env.local` 的 API URL 和服务状态。操作云端时核对已 link 项目。
不要在日志或提交中暴露数据库密码、PIN、密钥或数据 dump，临时连接凭证不写文件。

## 命令与脚本

| 入口 | 作用 |
| --- | --- |
| `pnpm run db:start` | 在本机 Docker 启动精简栈 |
| `pnpm run db:migrate` | 开发库增量 migration |
| `pnpm run db:lint` | 开发库 schema lint |
| `pnpm run test:db` | 开发库上回滚式业务风险和 API 权限测试 |
| `scripts/sync-production-to-dev.sh` | 用 production 业务数据覆盖开发库 |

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

有待执行的开发库迁移时，先核对目标。回滚测试通过本机 CLI 执行预定的测试 SQL。

## 生产库迁移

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

## 生产数据同步到开发库

```bash
./scripts/sync-production-to-dev.sh
```

同步前先将生产库 迁移到当前版本。脚本按当前仓库记录的项目 ref 导出并校验
生产库业务表，然后在本机 Docker 上启动精简栈并迁移开发库。覆盖前必须输入 `SYNC dev`，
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

生产同步要求两端已应用同一迁移。投资账户、计划、逐笔记录和报价随业务表一起恢复。
COPY 期间禁用普通触发器，导入后在同一事务恢复触发器，检查归属、起算时间、时区和日期连续性。
本地私有表 `investment.restore_guard` 的冻结标记不随 public 导出，恢复时自动写入。
副本保留原计划状态但不能启用、补赠或自动开户。模拟请用独立空白库。
手动恢复到开发环境也必须先在同一事务设置冻结标记并运行校验。储蓄账户删除脚本仅操作储蓄表。

## API 权限

`20260726165000_restore_api_privileges.sql` 恢复 API 对象权限，后续替换 RPC 签名的迁移
必须同时维护授权（例如交易请求 ID 迁移）。
`run_monthly_interest()` 与 `run_monthly_interest_impl()` 不允许
`anon` / `authenticated` 执行，由 postgres cron / `service_role` 结算。
`supabase/tests/api_privileges.sql` 验证角色权限。

浏览器权限与家庭 PIN 的适用范围见[账本权限边界](ledger-model.md#权限边界)。

pg_net 注册于 extensions，队列和函数仍在 net。迁移锁定空队列、保留响应与序列并重建相同版本。若队列非空或锁超时，等待发送完成后再重试。发布后检查行情连续性和双心跳。

## 永久删除单个账户

日常停用请在页面关闭零余额账户，保留历史。永久删除会清除账户、全部交易（包括已作废记录和请求回执）和利息日志，允许清除非零余额，保留孩子和其他账户。任何关联转账（包括已作废转账）都会阻止操作。

在目标环境的家长账户管理页点击账户旁的「复制账户 ID」。本机需要 Bash、jq、shasum，开发库使用 Docker，生产库使用已登录的 Supabase CLI 3。先预览，核对环境、孩子、账户名、余额和记录数。

```bash
id='粘贴完整账户 UUID'
./scripts/delete-account.sh --dev "$id"
./scripts/delete-account.sh --dev "$id" --execute
```

生产操作将两条命令中的 `--dev` 换为 `--prod`，务必核对输出的已链接项目 ref。开发库可能含生产库的同一 UUID，不能据此判断环境。执行时按提示输入 `DELETE 环境 账户名`。生产库还可能出现 CLI 自身的确认提示。

生产执行前脚本将目标快照写入 `.local-backups/deleted-accounts/` 并校验 SHA-256。JSON 含私人账本数据，请妥善保管，不能提交或公开。它仅含该账户、孩子姓名、余额、关联行数、交易和利息日志，恢复需人工核对。开发库不保留备份。

脚本在同一事务中锁定目标、比对预览快照、删除并检查残留，数据变化或核验失败会中止。若连接中断，请先重新预览核对结果。完成后刷新页面。再次从生产同步会覆盖开发库的改动。

## 投资运行检查

| 要检查什么 | 只读命令 | 看什么 |
| --- | --- | --- |
| 计划与账户 | `pnpm investment:status --production` | 状态、冻结、成员、待投、最后报价和结算任务。输出含家庭资料 |
| 采集和告警 | `pnpm market:report --days 1` | 样本缺口、告警、两路心跳 |
| 历史定价对照 | `pnpm market:report --days 45 --replay` | [回放口径与限制](#定价回放) |

在已关联生产项目且已登录 Supabase CLI 的仓库运行 `pnpm market:report`。默认查询最近 7 天，可用 `pnpm market:report --days 1` 指定 1 至 45 天。查询只读，无需启动 Docker。将结果保存为 Markdown 可用 `pnpm market:report > market-report.md`。

按新加坡时间显示，区间从首个可用样本或所选窗口起点开始，统计已结束的分钟，最新状态则包含当前分钟。告警次数按进入 DOWN 的次数统计，双池仅作诊断。每日定价和周末兑付见[账本模型](ledger-model.md)。

采集由 homebank-spy-watch 调用 spy-watch，每分钟调度。独立任务 homebank-spy-settle 每分钟执行 investment.watch_tick()，补记赠予并在窗口内尝试每日定价。任务正常时也可能返回 waiting。核对最后报价与到期时间，勿将暂时没有新成交当作停跑。

| 异常 | 核查与处理 |
| --- | --- |
| tick | 最近三分钟没有结算心跳。查 cron.job_run_details 和 investment.tick_status.finished_at |
| gift | 最近到期日仍有孩子缺少赠予。查家庭时区、开户时间和任务执行记录 |
| missing | 应定价的交易日收市仍无价格。检查临时休市、REST 时间、价差和暂停信号。后续成功定价才恢复 |
| calendar | 交易日历已过期。更新采集端 session 与数据库 investment.session_end，补测节假日与夏令时 |
| 转回结果不确定 | 按[原请求查回执](parent-guide.md#提交后没有收到结果)，避免重复操作 |

### 定价回放

运行 `pnpm market:report --days 45 --replay`。查询只读分钟样本，沿用采集端的纽约交易日历。A 在开盘后要求双池及告警恢复，B 从 10:00 起保持同样要求，C 从 10:00 起放宽双池和告警要求。B−A 衡量换时间的影响，C−B 衡量放宽核对的影响。差值为每份美元，缺价留空。

三组共用采集端身份、币种和停牌校验结果，要求链上暂停状态明确为否、发布至采样结束不超过 60 秒且不在未来、价差不超过 0.2%。回放无法复现结算任务启动时的样本年龄。C 仍依赖链上暂停信号。链上核对不足分钟按 dex 原因统计，可能包含汇率数据问题。偏差和异常价格仅用于研究，不能直接入账。

完整时段指查询范围覆盖开盘到收盘，缺失分钟单列。假设每天开盘前有一笔到期款，从各自定价窗口开始算等待，整场无价顺延到下一个完整交易日。片段只展示，未结等待按完整日结果推算。未模拟实际任务延迟、逐笔到期、区块回退和清仓。

回放仅估计定价机会，不重建历史告警的恢复等待，也不能据此补记成交。

### 采集诊断

查询使用已链接的生产项目。空结果说明尚无样本，先看 age 和 cron.job_run_details，再看 net._http_response 的状态码。Cron 成功只代表调度 SQL 已完成。超过 5 分钟无样本应检查项目状态、任务、函数日志和数据库连接。不要输出请求头或 Vault 值。

```bash
supabase db query --remote --read-only --file scripts/sql/spy-watch-status.sql
```

每分钟调度一次，使用当分钟一次性随机票据。REST、双池和 USDG 每分钟采集，不再轮询 RHSPY 预言机。仅对传输失败等临时异常重试，429 等下一轮。每源预算 30 秒。分钟样本滚动保留 45 天，状态变化保留 365 天。每次调度按 UTC 分钟清理，跨圣诞节和元旦的样本可在 1 月统一分析。REST 生成时间不代表成交时间，双池回看最多 3600 个区块。备用双池中间价仅供诊断，不向家庭账户写入。

监控日历采用 [NYSE 常规时段](https://www.nyse.com/trade/hours-calendars)，覆盖 2026 年 12 月至 2027 年底，届时须更新。临时休市需人工核实。休市仍采集，行情诊断不触发通知。正常交易时段检查 REST 生成时间 60 秒、池最近交易 300 秒、双池偏差 0.3%、与 REST 偏差 0.5%。外部告警依据结算健康状态，双池偏差只用于排查。

### 外部通知

生产项目通过 Edge Function Secrets 接入 Healthchecks.io 账户邮件。homebank-spy-worker 对应 SPY_WORKER_URL，homebank-spy-market 对应 SPY_MARKET_URL。两项均为 Simple，每分钟一次，宽限 4 分钟。最后成功心跳约 5 分钟后仍未收到信号会触发超时。主动 /fail 无需等待宽限结束。两项同时超时时先检查采集服务和网络。仅 market 异常时查 spy_watch.events 的 reason 和最近行情。

生产地址直接保存在 Supabase，未在本地保留。轮换时优先在 Dashboard 更新同名 Secret，确认两项都收到新心跳后再暂停旧检查。以下为 CLI 备用流程。

在 [Healthchecks](https://healthchecks.io/docs/) 建两个 Simple 检查，各设 1 分钟周期、4 分钟宽限，绑定邮件。把两个不同的 hc-ping.com UUID 地址分别保存到本地忽略文件 `.local-spy/alerts.env` 的 SPY_WORKER_URL 和 SPY_MARKET_URL，文件权限 600。仅在确认开启时执行以下命令。

```bash
supabase secrets set --env-file .local-spy/alerts.env
```

提交样本后发 worker 心跳，结算超过三分钟未运行、应赠未赠、收市缺价或日历过期时用 market 的 /fail，由外部服务按状态变化通知。请求不带家庭数据。disabled 为未配置，sent 只证明 HTTP 成功。核对两项最近心跳，再用独立测试检查模拟漏报、失败和恢复并确认邮件实际送达。演练后暂停测试检查，避免反复超时。

暂停使用 `select cron.unschedule('homebank-spy-watch')`，已接入监控时同步暂停检查。恢复前确认 Vault 的 spy_watch_url 为当前生产项目 HTTPS 源地址。仅在目标生产项目启用调度，禁止在开发副本配置生产地址。

```sql
select cron.schedule('homebank-spy-watch','* * * * *','select spy_watch.dispatch()');
```

## 投资发布与恢复

1. 核对项目、迁移清单、Git 提交和可恢复备份。先在隔离库演练，禁止在生产试单。取得发布授权后依次应用数据库迁移、更新有改动的 `supabase functions deploy spy-watch --use-api`、按[前端发布与验收](development.md#前端发布与验收)发布。不要启用旧 spy-tick。
2. 仅首次配置时核对 Vault 的 spy_watch_url、采集与日历，绑定 investment.watch_project(project)，登记 `select cron.schedule('homebank-spy-settle','* * * * *','select investment.watch_tick()')`。确认 disabled 且无投资记录，获准后运行 `pnpm investment:enable --production`。已有计划跳过此步，开发副本不得复制绑定、密钥或调度。
3. 核对原账本与两个角色的历史查询。检查 investment.daily_health()、最新 health.diagnostic 和双心跳。纽约 10:00 起检查每个交易日最多一个价格、同批到期资金使用同一价。当前日历覆盖至 2027 年末。
4. 账本异常时用 `pnpm investment:pause --production` 暂停，保留旧账并核查回执、报价与任务。旧分钟结算无法识别已转回现金，禁止直接恢复旧函数。确认问题解决后用 `pnpm investment:resume --production` 恢复，核对补赠与待投。
