# 开发与验证

数据库操作、生产发布与数据同步见 [数据库与运维](database.md)。

## 工具链

- Node.js 和 pnpm 版本以 [package.json](../package.json) 中的 `engines.node` 和 `packageManager` 为准
- Supabase CLI 3.x、独立 Docker CLI
- macOS 本机 Docker runtime 使用 [Colima](https://github.com/abiosoft/colima)

```bash
brew install colima    # 首次在 Mac 配置时
node --version          # 确认当前为 v26.x
pnpm install --frozen-lockfile
colima start
docker context ls
docker info --format '{{.Name}}'
```

pnpm 使用项目声明的版本。需要调用该版本时，可用
`npx --yes --package="$(node -p 'require("./package.json").packageManager')" -- pnpm`。
启动 Supabase 前确认当前 daemon 是本机 Colima；旧的 `DOCKER_HOST`、`DOCKER_CONTEXT`
可能覆盖当前 context。

若 Colima 将 `54321/54322` 监听到了所有网卡，把下面的规则合并到
`~/.colima/_lima/_config/override.yaml`，再重启 Colima。在导入真实账本数据前，
用 `lsof -nP -iTCP:54321 -iTCP:54322 -sTCP:LISTEN` 核对两个端口仅监听回环地址。

```yaml
portForwards:
  - guestPortRange: [54321, 54322]
    hostPortRange: [54321, 54322]
    guestIP: "0.0.0.0"
    guestIPMustBeZero: false
    hostIP: "127.0.0.1"
    proto: tcp
```

## 日常开发

本机运行 PostgreSQL、GoTrue、Kong、PostgREST。启动后运行 `supabase status`，
使用 API URL（默认 `http://127.0.0.1:54321`）和本机 anon 或 publishable key
填写 `.env.local`。PostgreSQL 默认使用 `127.0.0.1:54322`。

```dotenv
VITE_SUPABASE_URL=http://127.0.0.1:54321
VITE_SUPABASE_ANON_KEY=<SUPABASE_LOCAL_ANON_OR_PUBLISHABLE_KEY>
```

```bash
pnpm run db:start
pnpm run dev
```

前端验证用 `pnpm run check`（含测试文件的 TypeScript 检查）。数据库验证见
[数据库与运维](database.md)。结束开发可用 `supabase stop` 停止栈并保留数据，再运行
`colima stop` 停止虚拟机。

## 前端发布与验收

前端由 Vercel 托管，生产入口是 <https://family-saving-ledger.vercel.app>。
`main` 的发布状态在 GitHub 对应提交的 Vercel 状态及 Production deployment 中查看；
验收时核对部署 SHA 与预期提交，再检查生产入口，不只检查构建完成状态。

仓库的 `vercel.json` 指定 Vite 和 `dist/`，安装与构建都通过 `npx` 调用
`package.json` 的 `packageManager` 指定的 pnpm。安装执行 `pnpm install --frozen-lockfile`，
构建执行 `pnpm run build`。依赖变更后运行 `pnpm install` 并一起提交 `pnpm-lock.yaml`。

Vercel 项目使用仓库根目录，构建 Node.js 版本由 `engines.node` 指定为 `26.x`。在 Production / Preview 环境分别配置
`VITE_SUPABASE_URL` 和 `VITE_SUPABASE_ANON_KEY`，指向对应的云端 Supabase；
这些 Vite 环境变量在构建时嵌入前端，修改后需要重新部署。

发布前运行 `pnpm run check`，提交后推送 `main`。Vercel 使用云端生产环境变量构建，
不要上传本机连接开发库的 `dist/`。前端构建不会执行数据库 migration；需要时按数据库文档另行发布。

发布后检查登录、余额、历史分页和刷新；在手机上检查安装、键盘遮挡及返回前台。
PWA 在启动、页面恢复、切换可见状态、恢复网络和每分钟检查新版本。顶部刷新按钮同时
刷新账本和检查版本，两者独立执行。静态资源可离线加载，账本读写仍需要 Supabase。
失败时应显示错误或重试入口，不应把加载失败显示成空账本。

用两个连续的生产构建验收，在家长设置页底部核对构建版本（UTC 时间戳）。

1. 同时打开两个窗口，在一个窗口输入记账金额和备注。发布新版后，在空闲窗口点刷新。
2. 空闲窗口应自动升级，编辑窗口的输入应保留。保存并点「完成」或关闭记账弹层后，该窗口应自动升级一次。
3. 在成员设置中填写草稿后切到「账户」，确认更新期间切回「成员」仍能看到草稿。
4. 模拟慢速写请求并离开设置，确认请求返回前页面不会自动重载。恢复网络和返回前台时也要验证检查能恢复。

iOS 暂停后台应用时无法运行定时器。自动更新保护不覆盖用户主动重载或系统终止页面。

## 投资模拟与回归

先按[数据库说明](database.md)启动本地 Supabase。以下命令使用新建的临时库；不需要生产连接、行情网络或额外依赖。

```bash
pnpm investment:seed
pnpm investment:run
pnpm investment:simulate --days 31
pnpm investment:simulate --years 10 --scenario recovery
pnpm investment:run
pnpm investment:test
pnpm investment:preview
```

- seed 核对未启用时有两个虚构孩子、零账户和零赠予。simulate 可以独立运行，默认一天横盘，天数和年数二选一。run 在 seed 后执行首日，已有模拟快照时从空库回放到同一时间，重试最后一轮并逐项核对原快照。不会推进一天。
- 起点固定为新加坡 2027 年 1 月 1 日 08:15，含首日。可选 1 至 3653 天或 1 至 10 个日历年。每个家庭日只取一次模拟报价，按纽约周交易窗口判断，不模拟特别休市或真实心跳。使用虚构价格，不代表历史业绩。
- flat 横盘 750 美元，rise 涨至 1500，fall 跌至 375，crash 跌至 150。recovery 先跌至 375 再回到 750，reversal 先涨至 1500 再回到 750。outage 首日 750，之后停机七天，再按 800 等待开市补投。
- `pnpm investment:preview` 在本机展示最近一次模拟的两份投资卡，从 Git 忽略的 `spy-simulation.local` 读取。切换场景后重启预览。用 `pnpm investment:simulate-receipts` 替换快照，检查跨期、储蓄回执、无储蓄账户和切换孩子。
- `pnpm investment:test` 在本机 Docker 的随机临时库验证迁移、每日赠予、节假日、停采恢复、七种价格路径、十年持有、家长命令、并发重试、导出恢复与冻结。不会覆盖预览或开发库。临时库不注册生产任务，测试结束后释放。
- `pnpm run test:db` 在开发库回滚验证权限、调度和资金操作。每日定价、纯现金和混合清仓见[结算测试](../supabase/tests/watch_settlement.sql)。`pnpm investment:edge` 仅用于独立预言机联调，需要 Deno 2 和外部 RPC，不用于生产验收。

## 本机连接排查

`docker context ls` 只显示当前目标。用 `docker --context colima version` 确认 Server 可达，再用 `supabase status` 检查本地服务。检查磁盘先运行 `docker system df -v`。停止开发保留数据卷，避免删除 Colima 虚拟机或执行清卷操作。
