# 开发与验证

数据库命令、数据库 production 发布和数据同步见 [数据库与运维](database.md)。

## 工具链

- Node.js 26.x（LTS）、pnpm 12.29.0；本机通过全局 mise 配置选择 Node.js 26，
  Vercel 使用 `package.json` 的 `engines.node`，pnpm 版本由 `packageManager` 声明
- TypeScript `~6.0.3`，当前 Vue 类型检查与 `typescript-eslint` 仍需 TypeScript 6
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

首次部署此机制时，已打开的旧版页面缺少重载监听器，需在完成操作后重新加载页面。
iOS 暂停后台应用时无法运行定时器。自动更新保护不覆盖用户主动重载或系统终止页面。

## SPY 本地模拟与回归（2D）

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
- test 自动核对期限、七条价格路径、十进制定点份额、逐日赠予和趋势总额、双连接、暂停恢复和导出恢复冻结。不会覆盖最近的预览。双连接同时重放同一笔追加和清仓，核对储蓄与投资各记一次。三年横盘演练中，甲每月扣 25 SGD 追加 20 USD，共 36 次。乙在第三年 6 月 15 日全额转回，第二期从次日继续。
- preview 仅在本机回环地址展示最近一次成功模拟的两份投资卡。打开终端打印的地址，切换孩子、切换趋势范围并展开每月赠予。账户视图更新前的旧快照需重新生成才能显示趋势和分月明细。快照来自真实只读查询，预览不连接数据库。切换场景后停止并重新启动预览。快照文件 `spy-simulation.local` 已由 Git 忽略。

2026-12-13 验收样例：十年 recovery 共 3653 个家庭日，每人已投 18265 USD，模拟市值 25318.73 USD。首月 flat 截至周日每人已投 145 USD，另有 10 USD 待投。浏览器分别在 320、390、1280 像素宽度核对翻页、切换和重载。

## 4B 真实行情联调

本机需 Deno 2、Node 26 和运行中的开发库。运行 `pnpm investment:edge`，首次使用需下载固定版本的 postgres 客户端。脚本使用本机 Docker 在 54322 端口对应的项目容器创建随机临时库，导入迁移与两个虚构孩子，使用 Deno 回环 HTTP 服务验证签名、关闭状态、补赠和真实 RPC。临时库起始没有行情验收记录，真实样本只能等待。随后在同一临时库用固定时钟与合成信号验证成交和重放。结束释放临时库，不修改预览快照。

`pnpm investment:test` 继续离线运行。模拟库跳过宿主 pg_cron 与 pg_net 安装。开发库的 `pnpm run test:db` 在回滚事务中验证调度注册、签名和请求入队，使用独立测试密钥。没有向云端投递。Deno 本机验证不覆盖托管网关、云端密钥或持续定时运行。

## 家长命令演练（4C）

`pnpm investment:test` 在随机临时库运行七项命令的业务流程，使用固定时钟、虚构成员、合成行情和模拟确认。同时演练交互菜单的多账户选择、提交响应丢失后查回执、清仓和历史查询。覆盖取消、暂停后查询、重复提交、恢复补赠、两次取价及跨期重放。无需 Deno。生产 CLI 参数通过 Vitest 模拟，数据库回滚测试验证启用时的调度和首次入队。常规验证不连接生产项目。操作示例见[家长后台命令](database.md#家长后台命令4c)。

## 综合验收（4D）

- `pnpm investment:test` 用临时库在旧版只读投资迁移后加入虚构储蓄、持仓和待投，再应用后续迁移。另从空库演练并发、导出恢复、损坏数据拒绝、三年策略、十年持有和七项家长命令。导出时 app_users 自引用可能触发 pg_dump 循环外键提示。恢复只在临时库事务内切换复制模式，恢复后核对逐笔记录、回执、报价、余额和持仓。清仓换轮演练预期拒绝第一次提交。
- `pnpm investment:edge` 连续两次请求真实 RPC，均禁止使用未验收的行情。随后模拟补赠后进程中断、取价中变更验收配置及暂停再恢复。检查旧请求无成交，恢复后每人只成交一次。
- `pnpm investment:simulate-receipts` 生成两天的虚构快照，替换上次本地预览。再运行 `pnpm investment:preview`，在 320、390、768 像素宽度分别查看第一位孩子的第二期和第一期回执，检查原币扣款、到账、份额和价格。切换到无储蓄账户的孩子，确认显示其 10 USD 赠予且无另一人的转回记录。重新加载并核对无横向溢出。单笔回执查询仍使用 `investment:receipt`。
- 正式发布前按[上线检查与故障处理](database.md#上线检查与故障处理4d)核对。离线检查不需要生产权限，联网验证单独执行。

### 圣诞节与元旦回归

`pnpm investment:test` 包含 2026 年 12 月 24 日至 2027 年 1 月 4 日的隔离演练。用虚构双池与 Token 报价经过行情判定、告警状态转换和数据库结算，每个时点执行两次。覆盖提前收市、跨年、停采、复市异常与恢复。两名孩子各应获得 12 笔赠予，合计每人 60 USD。模拟中 12 月 29 至 31 日的三笔赠予在新加坡 1 月 1 日凌晨成交，计入 1 月已投。演练不请求外部行情或发送告警。
