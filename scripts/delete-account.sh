#!/usr/bin/env bash
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."

die() { echo "错误：$*" >&2; exit 1; }
usage='用法：scripts/delete-account.sh --dev|--prod UUID [--execute]'
[[ $# == 2 || ( $# == 3 && $3 == --execute ) ]] || die "$usage"
id=$2
[[ $id =~ ^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$ ]] || die "$usage"
command -v jq >/dev/null || die "请安装 jq"
case "$1" in
  --dev)
    env_name=dev
    endpoint=${DOCKER_HOST:-}
    if [[ -n ${DOCKER_CONTEXT:-} || -z $endpoint ]]; then
      endpoint=$(docker context inspect "$(docker context show)" --format '{{.Endpoints.docker.Host}}')
    fi
    [[ $endpoint == unix:///* && -S ${endpoint#unix://} ]] || die "仅允许本机 Docker socket"
    unset DOCKER_CONTEXT
    export DOCKER_HOST="$endpoint"
    echo "开发库 dev · supabase_db_family-saving-ledger"
    ;;
  --prod)
    env_name=prod
    project=$(cat supabase/.temp/project-ref)
    [[ $project =~ ^[a-z0-9]{20}$ ]] || die "项目 ref 无效"
    echo "生产库 prod · $project"
    ;;
  *) die "$usage" ;;
esac

query() {
  if [[ $env_name == dev ]]; then
    docker exec supabase_db_family-saving-ledger psql -XqAt -v ON_ERROR_STOP=1 -U postgres -d postgres -c "$1"
  else
    supabase db query --remote="$project" -o json "$1" "${@:2}" |
      jq -er '
        if type == "object" then .rows else . end
        | if type != "array" then error("查询结果格式异常")
          elif length == 0 then ""
          elif length == 1 and (.[0].result | type) == "string" then .[0].result
          else error("查询结果异常，预期一条账户快照") end'
  fi
}

# Use the same deterministic snapshot for preview, backup and locked comparison.
snapshot="select jsonb_build_object(
  'account', a, 'owner', u.name, 'balance', public.get_account_balance(a.id)::text,
  'transactions', coalesce((select jsonb_agg(t order by t.id) from public.transactions t
    where t.account_id=a.id), '[]'),
  'logs', coalesce((select jsonb_agg(l order by l.id) from public.interest_log l
    where l.account_id=a.id), '[]'),
  'links', (select count(*) from public.transactions t where t.related_account_id=a.id
    or (t.account_id=a.id and (t.investment_kind is not null or t.related_account_id is not null or t.transfer_group_id is not null
      or t.type in ('transfer_in','transfer_out'))))
) as doc from public.accounts a join public.app_users u on u.id=a.owner_child_id
where a.id='$id' and u.role='child'"
hash="encode(sha256(convert_to(doc::text,'UTF8')),'hex')"
preview=$(query "select jsonb_build_object('data',doc::text,'hash',$hash)::text as result from ($snapshot) s" --read-only)
[[ -n $preview ]] || die "找不到孩子账户"
data=$(printf '%s' "$preview" | jq -er .data)
digest=$(printf '%s' "$preview" | jq -er .hash)
[[ $digest =~ ^[0-9a-f]{64}$ && $(printf '%s' "$data" | shasum -a 256) == "$digest  -" ]] || die "快照校验失败"
printf '%s' "$data" | jq -r '
  "孩子 \(.owner|@json)  账户 \(.account.name|@json)  ID \(.account.id)",
  "余额 \(.account.currency|@json) \(.balance)" + (if (.balance|tonumber)!=0 then " ⚠ 永久删除将清除非零余额" else "" end),
  "账户 1 条，交易 \(.transactions|length) 条，利息日志 \(.logs|length) 条，关联转账行 \(.links) 条"'
printf '%s' "$data" | jq -e '.links == 0' >/dev/null || die "存在关联转账或投资，拒绝删除"
if [[ $# == 2 ]]; then echo "仅预览，未修改数据。"; exit 0; fi
name=$(printf '%s' "$data" | jq -er '.account.name | select(test("[[:cntrl:]]")|not)')
expected="DELETE $env_name $name"
printf '永久删除请输入 %s\n> ' "$expected"
IFS= read -r answer && [[ $answer == "$expected" ]] || die "已取消"

if [[ $env_name == prod ]]; then
  dir=.local-backups/deleted-accounts
  git check-ignore -q "$dir/example.json" || die "备份目录未受 Git 忽略保护"
  mkdir -p "$dir"
  backup="$dir/$project-$id-$(date -u +%Y%m%dT%H%M%SZ).json"
  (set -C; printf '%s' "$data" > "$backup")
  [[ $(shasum -a 256 < "$backup") == "$digest  -" ]] || die "备份校验失败"
  echo "已备份到 $backup"
fi

# A single DO statement commits only after all checks succeed.
sql="do \$purge\$
declare actual text;
begin
  perform 1 from public.accounts where id='$id' for update;
  perform 1 from public.app_users u join public.accounts a on a.owner_child_id=u.id
    where a.id='$id' for share of u;
  perform 1 from public.transactions where account_id='$id' for update;
  perform 1 from public.interest_log where account_id='$id' for update;
  select $hash into actual from ($snapshot) s where doc->>'links'='0';
  if actual is distinct from '$digest' then raise exception '数据已变化，请重新预览'; end if;
  delete from public.transactions where account_id='$id';
  delete from public.accounts where id='$id';
  if not found or exists (select from public.accounts where id='$id')
    or exists (select from public.transactions where account_id='$id' or related_account_id='$id')
    or exists (select from public.interest_log where account_id='$id')
  then raise exception '删除核验失败'; end if;
end \$purge\$;"
if [[ $env_name == dev ]]; then
  query "$sql"
else
  supabase db query --remote="$project" "$sql"
fi
echo "已删除并核验，账户、交易和利息日志均无残留。"
