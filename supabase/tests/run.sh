#!/usr/bin/env bash
# Runs every SQL/RLS test against a THROWAWAY local Postgres 16 (never a Supabase project).
# For each supabase/tests/*.test.sql file it:
#   1. (re)creates database $TEST_DB
#   2. applies 00_local_supabase_stub.sql, every migration in file-name order, and supabase/seed.sql
#   3. runs the test file and counts its "PASS" lines; the first ERROR or FAIL stops the run
#
# New tests need no changes here or in README: add a new supabase/tests/<topic>.test.sql file.
# Connection comes from the usual libpq variables (PGHOST, PGPORT, PGUSER); the user must be a
# superuser on that throwaway server. Example:
#   PGHOST=localhost PGUSER=postgres bash supabase/tests/run.sh
#   bash supabase/tests/run.sh org_onboarding     # run one file
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
TEST_DB="${TEST_DB:-membership_test}"
PSQL=(psql -X -q -v ON_ERROR_STOP=1)
OUT="$(mktemp)"
trap 'rm -f "$OUT"' EXIT

if [ $# -gt 0 ]; then
  TESTS=(); for t in "$@"; do TESTS+=("$ROOT/supabase/tests/${t%.test.sql}.test.sql"); done
else
  TESTS=("$ROOT"/supabase/tests/*.test.sql)
fi

total=0
for test in "${TESTS[@]}"; do
  "${PSQL[@]}" -d postgres -c "drop database if exists \"$TEST_DB\"" -c "create database \"$TEST_DB\"" >/dev/null
  "${PSQL[@]}" -d "$TEST_DB" -f "$ROOT/supabase/tests/00_local_supabase_stub.sql" >/dev/null
  for migration in "$ROOT"/supabase/migrations/*.sql; do
    "${PSQL[@]}" -d "$TEST_DB" -f "$migration" >/dev/null
  done
  "${PSQL[@]}" -d "$TEST_DB" -f "$ROOT/supabase/seed.sql" >/dev/null
  if ! "${PSQL[@]}" -d "$TEST_DB" -f "$test" >"$OUT" 2>&1 || grep -qE "ERROR|FAIL" "$OUT"; then
    grep -E "PASS|FAIL|ERROR" "$OUT" | sed 's/^.*NOTICE:  //'
    echo "FAILED: $(basename "$test")"
    exit 1
  fi
  n=$(grep -c "PASS" "$OUT" || true)
  total=$((total + n))
  echo "ok  $(basename "$test"): $n checks"
done
"${PSQL[@]}" -d postgres -c "drop database if exists \"$TEST_DB\"" >/dev/null
echo "PASSED: $total checks in ${#TESTS[@]} files"
