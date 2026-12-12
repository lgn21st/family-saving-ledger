# 开发与验证

数据库命令、数据库 production 发布和数据同步见 [数据库与运维](database.md)。

## 工具链

- Node.js 24.20.0（LTS）、pnpm 10.34.6；`engines.node` 的 `24.x` 对齐 Vercel，
  本机 Node.js 版本由 `mise.toml` 固定，pnpm 版本仅由 `package.json` 的 `packageManager` 声明
- TypeScript `~6.0.3`（TypeScript 7 尚不被当前 ESLint / Vue 工具链支持）
- Supabase CLI 3.x、独立 Docker CLI
- macOS 本机 Docker runtime 使用 [Colima](https://github.com/abiosoft/colima)

```bash
brew install colima    # 首次在 Mac 配置时
mise install
pnpm install --frozen-lockfile
colima start
docker context ls
docker info --format '{{.Name}}'
```

pnpm 使用已有的全局安装；未安装时可运行 `corepack enable pnpm` 启用。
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

仓库的 `vercel.json` 固定 Vite、`dist/` 和以下安装、构建命令：

- 安装：`corepack pnpm install --frozen-lockfile`
- 构建：`corepack pnpm run build`

Corepack 按 `package.json` 的 `packageManager` 使用 pnpm 10.34.6；依赖版本统一由
`pnpm-lock.yaml` 管理。依赖变更后运行 `pnpm install` 并一起提交锁文件。
这避免自定义 `pnpm install` 命令选到 Vercel 镜像中的旧 pnpm，见
[Vercel 包管理器文档](https://vercel.com/docs/package-managers)。

Vercel 项目使用仓库根目录、Node.js `24.x`，在 Production / Preview 环境分别配置
`VITE_SUPABASE_URL` 和 `VITE_SUPABASE_ANON_KEY`，指向对应的云端 Supabase；
这些 Vite 环境变量在构建时嵌入前端，修改后需要重新部署。

发布前运行 `pnpm run check`，提交后推送 `main`。Vercel 使用云端生产环境变量构建，
不要上传本机连接开发库的 `dist/`。前端构建不会执行数据库 migration；需要时按数据库文档另行发布。

发布后检查登录、余额、历史分页和刷新；在手机上检查安装、键盘遮挡及返回前台。
PWA 在启动、回到前台、恢复网络和每分钟检查新版本，下载完成后立即升级并刷新；静态资源可离线加载，
账本读取和写入仍需要 Supabase。失败时应显示错误或重试入口，不应把加载失败显示成空账本。

更新不等待编辑或提交结束，未保存的界面草稿会被刷新清除。新 Service Worker 自行激活
并刷新页面，旧页面上的等待条件不能阻止更新。iOS 暂停后台应用时不能执行检查，回到
前台后会检查；验收应连续发布两个版本，确认打开的 PWA 自动切换到第二个版本。
