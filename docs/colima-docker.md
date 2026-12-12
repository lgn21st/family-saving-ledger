# Colima 的 Docker runtime 速查与上手

适用于 Apple Silicon Mac。以本机正在使用的 **Colima 0.10.3** 和 Family Saving Ledger 为例。

Mac 上的 `docker` 是客户端。Colima 启动一台 Linux 虚拟机，Docker Engine 和容器在虚拟机里运行。Docker context 决定客户端要连哪一个 Engine。**context 显示为 `colima` 只说明选中了连接目标**，用 `docker --context colima version` 看到 `Server` 才说明 Engine 可达。[Colima FAQ](https://colima.run/docs/faq/)、[Docker contexts](https://docs.docker.com/engine/manage-resources/contexts/)

## 一页速查

| 想做什么 | 命令 |
| --- | --- |
| 启动默认虚拟机 | `colima start` |
| 查看虚拟机状态与 socket | `colima status` |
| 列出所有虚拟机配置 | `colima list` |
| 停止或重启默认虚拟机 | `colima stop` / `colima restart` |
| 查看当前 context 及所有端点 | `docker context show` / `docker context ls` |
| 查看 Colima 实际连接地址 | `docker context inspect colima --format '{{.Endpoints.docker.Host}}'` |
| 查看本机 Engine 版本 | `docker --context colima version` |
| 设为 Docker CLI 的默认目标 | `docker context use colima` |
| 列出运行中或所有容器 | `docker --context colima ps` / `docker --context colima ps -a` |
| 查日志或进入容器 | `docker --context colima logs --tail 100 容器名` / `docker --context colima exec -it 容器名 sh` |
| 查看镜像和数据卷 | `docker --context colima image ls` / `docker --context colima volume ls` |
| 查看容器资源和 Docker 磁盘用量 | `docker --context colima stats --no-stream` / `docker --context colima system df -v` |
| 查看虚拟机内的磁盘用量 | `colima ssh -- df -h` |

`colima ssh` 进入虚拟机；`docker exec` 进入某个已运行的容器，需要镜像里有对应命令（例如 `sh`）。[Colima 命令参考](https://colima.run/docs/commands/)、[Docker CLI 参考](https://docs.docker.com/reference/cli/docker/)

## 1. 第一次启动

这台 Mac 已完成安装。换到一台新 Mac 时，可以用与当前环境相同的配置起步。

```bash
brew install docker colima
colima start --runtime docker --vm-type vz --cpus 2 --memory 4 --disk 20
docker context ls
docker --context colima version
```

`vz` 使用 macOS 的 Virtualization.framework。这里给虚拟机 2 个 vCPU、4 GiB 内存和 20 GiB 容器数据盘。以后直接运行 `colima start`，会沿用已保存的配置。默认配置文件在 `~/.colima/default/colima.yaml`。需要调整资源时，用 `colima stop` 后接 `colima start --edit`；数据盘创建后只支持增大。[Colima 配置](https://colima.run/docs/configuration/)、[Colima 命令参考](https://colima.run/docs/commands/)

## 2. 跑一次临时 Web 容器

启动一个仅 Mac 本机访问的 Nginx。首次执行会拉镜像。以下示例使用空闲的 `8080`；若已占用，可同步修改发布端口和访问地址。

```bash
docker --context colima run --rm -d --name colima-web-demo \
  -p 127.0.0.1:8080:80 nginx:alpine

curl -fsS --retry 5 --retry-all-errors --retry-delay 1 -o /dev/null \
  -w 'HTTP %{http_code}\n' http://127.0.0.1:8080/
docker --context colima logs --tail 10 colima-web-demo
docker --context colima stop colima-web-demo
```

看到 `HTTP 200` 就验证了从 Mac 到容器的请求路径。映射中的 `8080` 是 Mac 上访问的端口，`80` 是容器内端口。`--rm` 会在停止后自动移除演示容器，镜像仍可供下次启动复用。[Docker 端口发布](https://docs.docker.com/engine/network/port-publishing/)、[Lima 端口转发](https://lima-vm.io/docs/config/port/)

## 3. 日常开发账本

在账本仓库根目录执行。先核对 context 和 Engine，再启动项目自己管理的精简 Supabase 栈。

```bash
colima start
docker context show
docker --context colima info --format '{{.Name}} {{.Architecture}}'

pnpm run db:start
pnpm run dev
```

预期 context 为 `colima`、Engine 输出为 `colima aarch64`。在浏览器打开 Vite 打印的地址。账本 API 使用 `127.0.0.1:54321`，Postgres 使用 `127.0.0.1:54322`。本机的 Lima override 已把这两个端口限制在回环地址。换机或调整网络配置后，可用下面的命令检查监听范围。[项目开发说明](development.md)

```bash
lsof -nP -iTCP:54321 -iTCP:54322 -sTCP:LISTEN
docker --context colima logs --tail 80 supabase_db_family-saving-ledger
```

结束开发时，先在 Vite 终端按 `Ctrl+C`，再停止 Supabase，最后按需关闭虚拟机。

```bash
supabase stop
colima stop
```

账本数据在命名卷 `supabase_db_family-saving-ledger` 里。上面的停机顺序会保留数据。下次用 `colima start` 和 `pnpm run db:start` 重新启动。[数据库运维](database.md)、[Docker 数据卷](https://docs.docker.com/engine/storage/volumes/)

## 4. 常见故障从哪里查

| 现象 | 先做什么 |
| --- | --- |
| `Cannot connect to the Docker daemon` | 依次执行 `colima status`、`docker context ls`、`docker --context colima version`，定位是 VM 未启动、目标错了，还是 Engine 未就绪。 |
| 指定 `--context colima` 能用，普通 `docker` 连不上 | 在当前终端检查 `DOCKER_HOST`、`DOCKER_CONTEXT` 和 `DOCKER_CONFIG`。确定是迁移遗留值后，可在当前终端执行 `unset DOCKER_HOST DOCKER_CONTEXT`，再执行 `docker context use colima`。 |
| Docker 正常，浏览器访问失败 | 用 `docker --context colima ps -a`、容器日志和 Mac 上的 `lsof` 顺着容器状态、端口映射、Mac 监听排查。 |
| 镜像提示架构不匹配或运行慢 | 优先查镜像有没有 `linux/arm64`。`linux/amd64` 例外场景需要兼容机制，可用 `--platform linux/amd64` 显式选择镜像架构。 |
| 找不到 `docker compose` 或 `docker buildx` | 它们是独立 Docker CLI 插件。这台 Mac 当前只装了 CLI，账本的 `supabase start` 流程无需这两个插件。 |
| 磁盘快满 | 用 `docker --context colima system df -v` 看 Docker 对象，用 `colima ssh -- df -h` 看虚拟机文件系统，用 Mac 上的 `df -h .` 看宿主磁盘。三种用量反映不同层。 |

只想暂停开发，选 `supabase stop` 和 `colima stop`。清磁盘时，先用 `system df -v` 找到具体镜像或缓存再处理。**删除数据库卷、`supabase stop --no-backup`、`colima delete --data` 都可能删除现有账本数据**。`colima delete` 即使省略 `--data` 也会拆掉虚拟机，运行时数据需用同一 profile 和 runtime 恢复。日常停机用 `colima stop`。[Docker 清理范围](https://docs.docker.com/engine/manage-resources/pruning/)、[Colima 删除说明](https://colima.run/docs/commands/#colima-delete)
