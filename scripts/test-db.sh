#!/usr/bin/env bash
set -euo pipefail

script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
source "$script_dir/lib/dev-db.sh"
cd "$_fsl_repo_root"
db_url="$(dev_db_url)"

run_rollback_test() {
  local file="$1"
  local sentinel="$2"
  local label="$3"
  local output
  local status

  set +e
  output="$(supabase db query --file "$file" --remote="$db_url" --yes 2>&1)"
  status=$?
  set -e

  if [[ ${status} -ne 0 && "${output}" == *"error: ${sentinel}"* ]]; then
    echo "${label} passed (transaction rolled back)."
    return 0
  fi

  echo "${output}"
  if [[ ${status} -eq 0 ]]; then
    echo "${label} did not emit the rollback sentinel."
    return 1
  fi

  return "${status}"
}

run_rollback_test \
  supabase/tests/business_risks.sql \
  BUSINESS_RISK_TESTS_PASSED \
  "Ledger business-risk integration tests"

run_rollback_test \
  supabase/tests/api_privileges.sql \
  API_PRIVILEGE_TESTS_PASSED \
  "API privilege integration tests"

run_rollback_test \
  supabase/tests/transaction_notes.sql \
  TRANSACTION_NOTE_TESTS_PASSED \
  "Transaction note integration tests"
