#!/usr/bin/env bash
set -euo pipefail

script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
cd "$script_dir/.."

run_rollback_test() {
  local file="$1"
  local sentinel="$2"
  local label="$3"
  local output
  local status

  set +e
  output="$(supabase db query --file "$file" 2>&1)"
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

run_rollback_test \
  supabase/tests/investment_calendar.sql \
  INVESTMENT_CALENDAR_TESTS_PASSED \
  "Investment calendar integration tests"

run_rollback_test \
  supabase/tests/investment_settlement.sql \
  INVESTMENT_SETTLEMENT_TESTS_PASSED \
  "Investment settlement integration tests"

run_rollback_test \
  supabase/tests/investment_read.sql \
  INVESTMENT_READ_TESTS_PASSED \
  "Investment read integration tests"

run_rollback_test \
  supabase/tests/investment_transfers.sql \
  INVESTMENT_TRANSFER_TESTS_PASSED \
  "Investment transfer integration tests"

run_rollback_test \
  supabase/tests/investment_tick.sql \
  INVESTMENT_TICK_TESTS_PASSED \
  "Investment scheduled tick integration tests"

run_rollback_test \
  supabase/tests/investment_admin.sql \
  INVESTMENT_ADMIN_TESTS_PASSED \
  "Investment parent command tests"

run_rollback_test supabase/tests/spy_watch.sql SPY_WATCH_TESTS_PASSED "Observer isolation and dispatch"
run_rollback_test supabase/tests/watch_settlement.sql WATCH_SETTLEMENT_PASSED "Watch settlement and payout"
