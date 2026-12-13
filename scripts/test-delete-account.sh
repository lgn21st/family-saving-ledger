#!/usr/bin/env bash
# Offline preview regression test. Only a fake CLI and project ref are available.
set -euo pipefail
cd "$(dirname "$0")/.."
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp/scripts" "$tmp/supabase/.temp"
cp scripts/delete-account.sh "$tmp/scripts/"
cd "$tmp"
echo aaaaaaaaaaaaaaaaaaaa > supabase/.temp/project-ref
cat > supabase-cli <<'MOCK'
#!/usr/bin/env bash
[[ $1 == db && $2 == query && $3 == --remote=aaaaaaaaaaaaaaaaaaaa && $7 == --read-only ]] || exit 1
printf '%s\n' "$response"
MOCK
mkdir bin
mv supabase-cli bin/supabase
chmod +x bin/supabase
export PATH="$tmp/bin:$PATH"
[[ $(command -v supabase) == "$tmp/bin/supabase" ]]

id=00000000-0000-4000-8000-000000000001
data='{"account":{"id":"'"$id"'","name":"测试","currency":"SGD"},"owner":"示例","balance":"0","transactions":[],"logs":[],"links":0}'
digest=$(printf '%s' "$data" | shasum -a 256)
row=$(jq -cn --arg data "$data" --arg hash "${digest%% *}" '{result:({$data,$hash}|tojson)}')
export response
for response in "[$row]" "{\"rows\":[$row]}"; do
  output=$(scripts/delete-account.sh --prod "$id")
  [[ $output == *测试* && $output == *仅预览* ]]
done
for response in '[]' '{"rows":[]}' "[$row,$row]" '[{}]' '{}'; do
  if scripts/delete-account.sh --prod "$id" >/dev/null 2>&1; then
    echo "异常查询结果未被拦截" >&2
    exit 1
  fi
done
echo "账户删除预览离线测试通过"
