#!/usr/bin/env bash

set -euo pipefail
umask 077

readonly DB_CONTAINER="supabase_db_family-saving-ledger"
readonly APP_TABLES=(accounts app_users interest_log settings transactions investment_plan investment_accounts investment_quotes investment_entries)

die() {
  printf '错误：%s\n' "$*" >&2
  exit 1
}

script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
repo_root="$(cd "$script_dir/.." && pwd -P)"
cd "$repo_root"

[[ $# -eq 0 ]] || die "用法：scripts/sync-production-to-dev.sh"
backup_root="$repo_root/.local-backups/production-sync"

for command_name in supabase docker pnpm git awk sort shasum; do
  command -v "$command_name" >/dev/null 2>&1 || die "缺少命令：$command_name"
done

[[ -f supabase/.temp/project-ref ]] || die "当前仓库尚未 link 到 production Supabase 项目"
production_ref="$(cat supabase/.temp/project-ref)"
[[ "$production_ref" =~ ^[a-z0-9]{20}$ ]] || die "已 link 的项目 ref 格式不正确"
# Pin both clients to the same local socket for this invocation.
docker_endpoint="${DOCKER_HOST:-}"
if [[ -n "${DOCKER_CONTEXT:-}" || -z "$docker_endpoint" ]]; then
  docker_endpoint="$(docker context inspect "$(docker context show)" --format '{{.Endpoints.docker.Host}}')"
fi
[[ "$docker_endpoint" == unix:///* && -S "${docker_endpoint#unix://}" ]] \
  || die "请先启动本机 Docker，并选择使用本机 Unix socket 的 context"
unset DOCKER_CONTEXT
export DOCKER_HOST="$docker_endpoint"
docker info --format '{{.ServerVersion}}' >/dev/null

mkdir -p "$backup_root"
backup_root="$(cd "$backup_root" && pwd -P)"
git check-ignore -q "$backup_root" || die "备份目录未被 Git 忽略"

timestamp="$(date -u '+%Y%m%dT%H%M%SZ')"
bundle_dir="$backup_root/production-$timestamp"
mkdir "$bundle_dir"
production_dump="$bundle_dir/public-data.sql"

printf '1/3 从 linked production 导出 public 数据...\n'
supabase db dump --data-only --use-copy --schema public --file "$production_dump" \
  --remote="$production_ref"
chmod 600 "$production_dump"

actual_tables="$(awk '
  /^COPY "public"\."/ {
    line = $0
    sub(/^COPY "public"\."/, "", line)
    sub(/".*/, "", line)
    print line
  }
  /^COPY public\./ {
    line = $0
    sub(/^COPY public\./, "", line)
    sub(/[ (].*/, "", line)
    print line
  }
' "$production_dump" | LC_ALL=C sort -u)"
expected_tables="$(printf '%s\n' "${APP_TABLES[@]}" | LC_ALL=C sort)"
[[ "$actual_tables" == "$expected_tables" ]] || die "production dump 的业务表范围不符"
shasum -a 256 "$production_dump" > "$production_dump.sha256"

printf '2/3 启动并迁移本机开发库...\n'
pnpm run db:start >/dev/null
docker inspect "$DB_CONTAINER" >/dev/null 2>&1 || die "找不到 $DB_CONTAINER"
pnpm run db:migrate

printf '\n归档目录：%s\n' "$bundle_dir"
read -r -p '输入 SYNC dev 以覆盖开发数据: ' confirmation
[[ "$confirmation" == "SYNC dev" ]] || die "已取消"

printf '3/3 单事务替换并校验开发库业务数据...\n'
printf -v truncate_tables 'public.%s, ' "${APP_TABLES[@]}"
truncate_sql="TRUNCATE TABLE ${truncate_tables%, } RESTART IDENTITY CASCADE;"
validate_sql="$(cat "$script_dir/sql/validate-synced-ledger.sql")"
docker exec -i "$DB_CONTAINER" psql -X -U postgres -d postgres \
  --single-transaction --set ON_ERROR_STOP=on \
  --command "$truncate_sql" \
  --command 'SET LOCAL session_replication_role = replica;' \
  --file - \
  --command 'SET LOCAL session_replication_role = origin;' \
  --command 'INSERT INTO investment.restore_guard VALUES (true) ON CONFLICT DO NOTHING;' \
  --command "$validate_sql" < "$production_dump"

printf '\n同步完成。\nproduction 归档：%s\n' "$production_dump"
