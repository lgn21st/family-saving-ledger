#!/usr/bin/env bash
# Isolate production maintenance migrations from outstanding investment migrations.
set -euo pipefail
cd "$(dirname "$0")/.."
[[ $(cat supabase/.temp/project-ref) == wjfxvbcupqagnzkfniyw ]] || exit 1
stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT
mkdir -p "$stage/supabase/migrations"
cp supabase/config.toml "$stage/supabase/"
cp -R supabase/.temp "$stage/supabase/"
cp supabase/migrations/20260*.sql supabase/migrations/202610*.sql supabase/migrations/20261212090[0-4]00_*.sql "$stage/supabase/migrations/"
supabase db push --workdir "$stage" --remote --dry-run
if [[ ${1:-} == --apply ]]; then
  supabase db push --workdir "$stage" --remote --yes
fi
