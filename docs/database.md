# 数据库与运维

## 账户视图发布顺序

先应用 `20261215120000_investment_history.sql` 并验证 `read_investment_history`，再发布前端。旧版首页仍可使用原摘要接口。新增索引和只读查询不改变持仓、定投、调度或清仓。

## 生产每日定价（20261215180000）

生产使用 spy-watch 和独立的 homebank-spy-settle。下文 4B 至 4D 的 Chainlink 凭据、spy-tick 调度和本机历史预检只适用于旧方案演练。不要在生产启用第二个定价任务。

- 用 `pnpm investment:status --production` 核对家庭、时区、冻结标志、任务、待投和最后报价。用 `pnpm market:report --days 1` 核对采集。两个 Healthchecks 监控采集和每日结算，排查时另查 cron.job_run_details 和 investment.tick_status.finished_at。连续三分钟未更新需核查任务。
- 首次部署仅在目标数据库核对 spy_watch_url、采集及日历后写入 investment.watch_project(project)，登记 `select cron.schedule('homebank-spy-settle','* * * * *','select investment.watch_tick()')`。确认未启用时任务成功且无投资记录，获准后运行 `pnpm investment:enable --production`。当前交易日历覆盖至 2027 年末，提前更新采集端和数据库提前收市时间。
- 用 `pnpm investment:pause --production` 暂停。恢复用 `pnpm investment:resume --production`，会补齐暂停期赠予。全额转回使用上次入账价，待投资金原额转回。恢复副本不得复制绑定或调度。

- 先发布数据库再部署 spy-watch，最后推送 main。确认 investment.daily_health() 正常、最新 health 有 diagnostic、两路 alerts 为 sent。纽约 10:00 后检查当日最多一个价格、两名孩子已到期资金使用同一价格。异常先暂停，保留历史流水。旧分钟结算不识别已退回现金，禁止直接恢复旧函数。
- 运行 `pnpm investment:manage --production`，选 3、家长、孩子和到账账户。根据可转回美元自行换算，填储蓄原币金额。核对预览后输入 y。预览会补赠，若金额与换算依据不符请取消后重算。周末同样可用。超时先查回执。选 2 仍为自主追加，储蓄立即扣款，下一家庭日 08:00 起等待定价。

本文是 schema、开发库、production 和相关脚本的唯一操作说明。
环境见 [开发与验证](development.md)。账本不变量与 RPC 列表见
[账本规则](ledger-model.md)。

## 环境

| 名称 | 是什么 | 怎么连 |
| --- | --- | --- |
| 开发库 | 本机 Docker 上的精简 Supabase（Postgres / GoTrue / Kong / PostgREST） | API 默认 `127.0.0.1:54321`，Postgres 默认 `127.0.0.1:54322` |
| production | 已 link 的云端 Supabase 项目 | `supabase db push --remote`；IPv4-only 用 Session Pooler |

Supabase CLI 3 的数据库命令默认指向本地栈。操作前核对当前目录、Docker endpoint、
`.env.local` 的 API URL 和服务状态。操作云端时核对已 link 项目。
不要在日志或提交中暴露数据库密码、PIN、密钥或数据 dump；临时连接凭证不写文件。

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
production 九张业务表，然后在本机 Docker 上启动精简栈并迁移开发库。覆盖前必须输入 `SYNC dev`，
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

2026-12-15 的 ledger_advisors 迁移收紧了早期全表授权。前端只使用 REST 和调用者权限 RPC，停用 pg_graphql。余额查询固定查找顺序，其余四个相关函数使用空 search_path。家庭 PIN 仍无法提供服务端身份隔离，具体边界见[账本规则](ledger-model.md#trusted-family-api-boundary)。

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

## SPY 赠予日历（2A）

本地增量迁移默认写入一条未启用计划，不开户、不调度、不读取行情。仅由数据库所有者在隔离测试中调用
`investment.change_plan(text)`（enable、pause、resume）和 `investment.book_gifts()`。
后者返回本次新增待投笔数。家长使用下文 4C 命令，不要在生产库直接调用内部函数。
使用 `pnpm run test:db` 验证，测试通过异常回滚模拟状态。

生产同步要求两端已应用同一迁移。新增 investment_plan、investment_accounts 和 investment_entries。
COPY 期间禁用普通触发器，导入后在同一事务恢复触发器，检查归属、起算时间、时区和日期连续性。
本地私有表 `investment.restore_guard` 的冻结标记不随 public 导出，恢复时自动写入。
副本保留原计划状态但不能启用、补赠或自动开户。模拟请用独立空白库。
手动恢复到开发环境也必须先在同一事务设置冻结标记并运行校验。储蓄账户删除脚本仅操作储蓄表。

## SPY 模拟结算（2B）

新增 investment_quotes，与投资账户和赠予共同导出。恢复后逐笔核对报价引用、发布时间与 18 位份额。
只在本地回滚测试中使用数据库所有者调用 `investment.settle`，测试在事务内替换结算时钟，结束时自动还原。
`investment.positions` 为内部估值视图，保留报价发布时间。服务端真实信号接入前禁止上线结算。

2026-12-13 本地验证使用两名虚构孩子。周一 07:59 的模拟报价只成交四笔周末赠予，
08:10 的独立场景按 750 USD 成交六笔，每人 0.020000000000000001 份。
另在临时库对 16 笔待投并发提交同轮报价，两连接分别更新 16 和 0 笔，均引用同一轮。
篡改份额的恢复样本被校验脚本拒绝。没有使用生产数据或真实预言机成交。

## SPY 投资卡（2C）

先应用只读查询迁移，再部署界面。查询由固定空搜索路径的数据库函数执行，浏览器没有投资表的直接访问权限。
`pnpm run test:db` 覆盖角色限制、未启用隐藏、分页、待投和过期估值。无需新增调度任务或启用投资计划。

## 投资模拟隔离

`pnpm investment:test` 和模拟命令仅通过本地 Docker Unix socket 在项目数据库容器内创建随机命名的
`spy_test_*` 空库。使用仓库迁移，跳过仅适用于宿主数据库的 pg_cron 安装和任务注册。
测试时钟只替换临时库中指定函数的时间读取。行情场景逐个事务回滚。双连接测试需要提交以验证锁竞争，
只操作本次临时库，随后在事务内导出恢复演练并验证冻结。pg_dump 可能提示 app_users 自引用，
恢复在 replica 模式导入后执行项目一致性检查。命令结束时删除本次临时库，不重置开发库。

## SPY 后台资金操作（第三阶段）

当前只在本地验证。执行 `pnpm investment:test` 演练并发、三年策略与恢复，执行 `pnpm run test:db` 回滚验证原币余额、份额、月结和跨期重试。可执行示例见 [双人演练](../scripts/sql/spy-strategies.sql) 和 [资金操作测试](../supabase/tests/investment_transfers.sql)。模拟报价和时钟只能在隔离测试中使用。

以下为数据库所有者使用的后台接口。浏览器、普通 API 角色和已冻结副本均不能办理新业务。真实行情、时段与暂停信号尚未完成验证，生产计划和调度保持关闭。

1. 家长先生成并保存请求 UUID。核对孩子、本人储蓄账户、币种和原币额。家长自行换算，系统不会校验汇率。
2. 追加前核对美元额。调用 `investment.transfer(actor, child, account, 'contribution', local_amount, usd, request)`，成功后保留交易 ID 与到期时间。
3. 清仓前由受信后台读取计划 generation 和同一区块的完整行情、特殊休市、暂停及排序服务状态。调用 `investment.transfer(actor, child, account, 'payout', local_amount, null, request, null, observation, generation, session_verified, oracle_paused, sequencer_ready)`。预览会结算到期款，不会兑付。核对期号、份额、轮次、美元总额和原币到账金额。
4. 确认时重新取价，将第八个参数换成完整预览 JSON，其余业务参数保持一致。每次观测最多允许 60 秒延迟，预览自首次观测起 5 分钟失效。变更轮次或金额需重新预览。不要手填行情、复用观测或将未知状态当作正常。
5. 超时先查 `investment.receipt(actor, request)`。未找到时使用相同请求 ID 及原参数重试。追加回执固定记录扣款承诺，实际成交见投资明细。发现换算错误应保留原记录并人工核对，当前没有自动冲正或永久退出命令。

恢复时校验成交份额、每期清仓、储蓄与投资双向引用及双方金额。含关联流水的储蓄账户不能物理删除。

## SPY 自动结算（4B）

本地迁移提供私有函数、运行状态和 pg_net。迁移不创建任务，不启用计划，不写入凭据。仍须完成主网排序服务、交易日历及连续运行验收。

- 数据库使用 pg_cron、pg_net、Vault 和 extensions.pgcrypto 的 HMAC 函数。Vault 中的 `spy_project_url` 是目标项目 HTTPS 根地址，`spy_tick_secret` 与 Edge 环境的 `SPY_TICK_SECRET` 使用相同的独立随机值，至少 32 字符。不得放入前端或日志。
- Edge 通过平台的 `SUPABASE_DB_URL` 连接数据库。使用私有表 `investment.clearance` 的 `sessions` 指定已核验的连续开放时段，格式为 UTC ISO 时间字符串对组成的 JSON 数组，每段左闭右开，最长五天。必须排除假日、提前收市和特殊停市。未提供时按空数组处理，到期不自动延用。
- `uptime_feed` 只允许填写已核验的本链排序服务状态合约，要求兼容 latestRoundData。`recovery_seconds` 为核定的正整数恢复等待秒数。当前尚无已确认的主网配置。不可用报价合约、测试网地址或 RPC 连通性替代。测试中的 3600 秒仅为合成场景。
- 完成上线审查后由启用流程在同一事务调用 `investment.schedule_ticks()`。同名任务 homebank-spy-tick 每 15 分钟执行一次，重复注册复用任务。暂停或冻结时 dispatch_tick 不发送请求。不要手工启用生产计划。
- `select * from investment.tick_status` 查询本环境最近一次运行。fetching 长时间未结束时检查 Edge 响应、配置和网络。inactive 不改记录。oracle_error、invalid_quote、closed、stale、paused_or_unknown、session_unverified、sequencer_unverified、quote_conflict 和 expired 均不应用新价格。accepted 且 filled 为零可能是尚无到期项目或重复调用。cron 投递成功不代表成交成功。

## 家长后台命令（4C）

在仓库根目录运行。每次明确选择 `--dev` 或 `--production`。开发库使用本机 Docker，生产库使用 Supabase CLI 已链接的项目。先查看项目标识和成员，再确认操作。生产库尚未通过上线验收。下面的生产示例仅读取状态。

```bash
pnpm investment:status --dev
pnpm investment:status --production
```

状态列出家庭时区、家庭日、首次启用时间、成员及账户 ID、各期持仓、待投金额及最早到期时间、最近报价和执行结果。时间戳使用 UTC。scheduled 表示 15 分钟任务存在且配置匹配。credentials 仅检查 Vault 的项目地址和密钥长度，不能证明 Edge 已部署或密钥匹配。tick 的 last_accepted_at 表示最近一次接受报价的时间，可能没有新成交。输出含家庭资料，请勿公开。

| 开发库命令 | 确认词 | 效果 |
| --- | --- | --- |
| `pnpm investment:enable --dev` | ENABLE | 核对起算日、参与孩子及全年预算后开户。重复操作不重置起算日 |
| `pnpm investment:pause --dev` | PAUSE | 暂停成交和新资金操作，保留持仓和日历 |
| `pnpm investment:resume --dev` | RESUME | 补齐暂停期间到期赠予 |

开发库启用只创建账户并补赠，不注册云端调度。生产启用及恢复会在同一事务注册或复用调度、将首轮请求入队，提交后才会发送。失败后先查状态。暂停不删除任务，调度器检查计划状态后直接返回。

### 交互式家长菜单

在项目目录执行 `pnpm investment:manage`，选择生产库或开发库，也可以用 `--production` 或 `--dev` 指定。每次执行一项操作。同步后的开发副本保持冻结，只能查看。菜单按姓名、账户名和编号末六位区分同名选项。

1. 查看投资账户。按孩子显示本期已投、待投、最近估值和报价时间。
2. 追加投资。依次选择家长、孩子和本人储蓄账户，核对币种与余额。以 SGD 账户为例，先填扣款金额 100，再填家长换算后的 77 USD。输入 y 确认后立即扣款，下一家庭日 08:00 起等待买入。
3. 全额清仓。先参考已成交部分最近估值，自行换算并输入储蓄账户到账金额。输入 PREVIEW 会结算全家到期款，取消也保留这些成交。核对最新美元金额、份额、价格和实际到账原币金额。输入 y 才会清仓，回车取消。估值与最新报价不符时可取消重填。仍有待投或无有效报价则无法清仓。清仓后自动进入下一期，继续每日赠予。
4. 查询历史回执。按时间倒序列出家长、孩子、账户、两种金额和请求编号。
5. 核对上次请求。仅在提交结果未核实时出现。提交前在当前项目的 `.local-spy/pending-<项目>.json` 保存请求，禁止分享。遇到中断，请在原目录和同一环境重开菜单，先查回执。查到则自动清除本地记录。未查到可用 RETRY 保留编号和金额重新确认，报价变化需重新预览。仅在确认原请求失败且无需重试时用 CLEAR 清除本地记录。请勿跨终端或换设备重复发起同一笔业务。

### 追加与全部转回

从 status 取得家长、孩子及该孩子的储蓄账户 UUID。每次新业务生成一个新的小写请求 UUID，先保存再提交。示例里的环境变量需替换为实际值。金额最多两位小数，原币金额由家长自行换算。

```bash
request=$(node -p 'crypto.randomUUID()')
echo "$request"
pnpm investment:contribute --dev --actor "$parent" --child "$child" --account "$savings" --amount 40 --usd 30 --request "$request"
pnpm investment:receipt --dev --actor "$parent" --request "$request"
```

核对扣款 40 原币和待投 30 USD 后输入 CONTRIBUTE。下一家庭日 08:00 开始等待合格报价。每次兑付需另建请求。

```bash
payout=$(node -p 'crypto.randomUUID()')
echo "$payout"
pnpm investment:withdraw --dev --actor "$parent" --child "$child" --account "$savings" --amount 280 --request "$payout"
pnpm investment:receipt --dev --actor "$parent" --request "$payout"
```

仅旧预言机演练中，输入 PREVIEW 后会结算家庭内已到期的款项，即使取消兑付也保留这些成交。核对本期份额、轮次、USD 总价和原币到账金额后输入 WITHDRAW。再次读取行情，变化时需重新预览。不能指定价格、份额或部分转回。超时先查 receipt，同一业务使用原请求 ID 和原参数重试。

### 上线限制

只有完成主网状态源、休市日历、恢复等待期、连续观察和部署验收后，才由数据库所有者登记一条当前项目的 `investment.clearance`。project 对应项目 ref，开发专用值为 local。reviewed_at 至 valid_until 为有限的审核有效期。该表不保存密钥，不从生产同步，也没有跳过验收的命令行选项。当前为空。自动结算与清仓共享此配置，Edge 使用 SUPABASE_URL 标识项目。部署时先应用迁移，再更新 Edge。

缺少有效验收时，生产启用、恢复、追加和所有环境的真实清仓均被拒绝。状态、原回执查询与暂停仍可用。开发库可独立演练启用和追加，完整模拟请使用临时库命令。

## 上线检查与故障处理（4D）

### 只读预检

```bash
pnpm investment:preflight --dev
pnpm investment:preflight --production
```

本机自动采样已停用。以下为 4D 历史预检，当前 5C 使用 `pnpm market:report`，不得以报告代替上线许可。两者使用本机 .local-spy 观察日志与目标库的 status，摘要不打印家庭成员和账户明细。退出码 1 表示无法完成检查，2 表示有待核验项，0 表示可进入人工复核。开发库始终标记为演练。预检不会写入验收记录、发起成交、注册任务或启用计划。

自动检查采用保守的观察标准。最近一次采样距今不超过 30 分钟，最近连续样本覆盖七天，每个 15 分钟时段至少有一个品种、精度、链、代理、轮次、价格和暂停标识齐全的样本。按纽约时区检查周日 18:00 前一格及其后 24 小时，要求读到复市后发布的新轮次。旧缺口单独保留。特殊休市、假日复市延期或采样中断均需人工解释并延长观察。只读检查不会代替数据库成交校验。观察结束后应保留原日志和当时报告，过期报告不能证明当前行情正常。

### 发布顺序

1. 核对 Git 提交、项目 ref 和迁移清单。保留可恢复的发布前备份，在隔离库验证恢复，记录原应用和 Edge 版本。禁止将生产凭据复制到演练环境。
2. 获得目标环境部署授权后，按顺序应用迁移、更新 spy-tick 及只读 PWA。首次部署检查 disabled、零投资账户、零待投、无 SPY 任务。核对旧版 PWA 更新后仍能读取原储蓄余额，未启用时投资卡隐藏。已有活跃计划不能重置为 disabled。
3. 在隔离的云端测试项目验证真实网关、错误签名拒绝、Vault 与 Edge 签名一致、定时投递和失败告警。至少覆盖相邻两个调度周期、暂停恢复及一次实际开市。逐人核对到期日、成交轮次和份额。不得用正式家庭账本试单。
4. 人工核对观察期、异常样本、特殊休市、排序服务主网状态源及恢复等待期。未确认时保留空验收记录。全部通过后再按 4C 登记目标项目验收，并运行生产只读预检。核对令牌、配置到期时间和预期启用日。
5. 只有家长明确决定开始赠予后才执行生产 enable。核对起算日、成员、当日是否已过家庭日 08:00 和年度预算。确认一次后查看 status，验证首次投递、唯一调度、首次有效成交及次日每人一笔。生产验收记录只保留脱敏结果。

### 异常处理

| 现象 | 处置与恢复检查 |
| --- | --- |
| 调度无记录、长时间 fetching 或返回 503 | 检查 cron 运行历史、pg_net 响应、网关签名、Edge 日志与时钟。确认补赠是否已提交。恢复后核对漏日和唯一性，不手填历史价格 |
| 过期、暂停、时段或排序服务未知 | 保留待投和上次估值，检查来源与验收到期日。不得强制成交或改用其他价格 |
| 清仓换轮、回执超时 | 先用原请求 ID 查询。已有回执即结束。未成交时重新预览，并核对原币额和期号 |
| 部署后数据异常 | 先暂停，记录计划版本与在途请求，复核备份。仅回退兼容的应用与函数，不撤销已记账事件。恢复副本保持冻结，逐笔核对后另行批准恢复 |

## SPY 独立观察服务

2026-12-15 在已链接生产项目启用 homebank-spy-watch。与 spy-tick 分离，不调用账本 RPC。观察迁移排在尚未上线的投资迁移前，已有完整投资开发库需要先检查待迁移清单再运行 `supabase migration up --include-all`。初次隔离发布使用 `bash scripts/spy-watch-release.sh` 核对 dry-run，仅在待推送内容限于已审查的观察与安全维护迁移时追加 `--apply`。后续更新函数用 `supabase functions deploy spy-watch --use-api`。

查询使用已链接的生产项目。空结果说明尚无样本，先看 age 和 cron.job_run_details，再看 net._http_response 的状态码。Cron 成功只代表调度 SQL 已完成。超过 5 分钟无样本应检查项目状态、任务、函数日志和数据库连接。不要输出请求头或 Vault 值。

```bash
supabase db query --remote --read-only --file scripts/sql/spy-watch-status.sql
```

每分钟调度一次，使用当分钟一次性随机票据。REST、双池和 USDG 每分钟采集，不再轮询 RHSPY 预言机。仅对传输失败等临时异常重试，429 等下一轮。每源预算 30 秒。分钟样本滚动保留 45 天，状态变化保留 365 天。每次调度按 UTC 分钟清理，跨圣诞节和元旦的样本可在 1 月统一分析。REST 生成时间不代表成交时间，双池回看最多 3600 个区块。备用双池中间价仅供诊断，不向家庭账户写入。

监控日历采用 [NYSE 常规时段](https://www.nyse.com/trade/hours-calendars)，覆盖 2026 年 12 月至 2027 年底，届时须更新。临时休市需人工核实。休市仍采集，行情诊断不触发通知。正常交易时段检查 REST 生成时间 60 秒、池最近交易 300 秒、双池偏差 0.3%、与 REST 偏差 0.5%。两源失效或偏差连续 3 轮、REST 5 轮、DEX 10 轮触发异常，身份异常等立即触发。连续 3 轮正常或正常休市解除。阈值只用于观察。

### 外部通知

2026-12-15 已通过生产项目 Edge Function Secrets 接入 Healthchecks.io 账户邮件。homebank-spy-worker 对应 SPY_WORKER_URL，homebank-spy-market 对应 SPY_MARKET_URL。两项均为 Simple，每分钟一次，宽限 4 分钟。最后成功心跳约 5 分钟后仍未收到信号会触发超时。主动 /fail 无需等待宽限结束。两项同时超时时先检查采集服务和网络。仅 market 异常时查 spy_watch.events 的 reason 和最近行情。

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
