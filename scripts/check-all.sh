#!/bin/sh
# Every check a build must pass before it lands (CLAUDE section 3, CC13 spec section 1 item 3).
# Run from anywhere:  sh scripts/check-all.sh
#
# Order: lint, type check, generated types in sync, production build, unit tests (at today's date,
# 2027-01-01 and 2027-03-15), browser tests. Each exit code is read on its own, never through a pipe.
# The first failure stops the run with a non-zero exit. It uses its own database, kanban folder and
# port 3190 (never 3000 or 3100) and makes no real outside call.
set -u

REPO_DIR="$(cd "$(dirname "$0")/.." && pwd)"
cd "$REPO_DIR" || exit 1

PORT="${CC_E2E_PORT:-3190}"
case "$PORT" in
  319[0-9]) ;;
  *) echo "check-all: port $PORT refused. Tests use 3190 to 3199." >&2; exit 2 ;;
esac

WORK="$(mktemp -d "${TMPDIR:-/tmp}/cc-check-all.XXXXXX")" || exit 1
export CC_E2E_PORT="$PORT"
export CC_DB_PATH="$WORK/cc.db"
export CC_KANBAN_DIR="$WORK/kanban"
export CC_UPDATER_STATE="$WORK/updater-state.json"
export CC_ALERT_DIR="$WORK/alerts"
export CC_HEAVY_LOCK="$WORK/heavy-work.lock"
export CC_SECRET_KEY="00000000000000000000000000000000000000000000000000000000000000ff"
export CC_JOSH_PASSWORD="josh-dev-password"
export CC_CHRISTINE_PASSWORD="christine-dev-password"
# Never inherit a live switch: every outside service stays a stub.
unset CC_INSTALLED CC_LIVE_AI CC_LIVE_FEEDS CC_LIVE_GITHUB CC_LIVE_PHONE CC_UPDATER_LIVE CC_DIST_DIR CC_TEST_NOW CC_CLAUDE_BIN CC_MESSAGES_DB CC_CALLS_DB CC_OSASCRIPT CC_TEXT_WAIT_MS CC_VOICEMAIL_DB CC_REPORT_WAIT_MS CC_STUB_GOOGLE CC_STUB_SWEEP CC_STUB_EZB CC_STUB_CITY CC_DRIVE_HELPER CC_DRIVE_WAIT_MS CC_DRIVE_FIXTURE

COMMIT="$(git rev-parse HEAD 2>/dev/null || echo unknown)"
DIRTY="$(git status --porcelain 2>/dev/null)"
SUMMARY="$WORK/summary.txt"
: >"$SUMMARY"
STARTED="$(date +%s)"

echo "check-all: commit $COMMIT$([ -n "$DIRTY" ] && echo ' (with uncommitted changes)')"
echo "check-all: started $(date '+%Y-%m-%d %H:%M:%S'), port $PORT, logs in $WORK"

finish() {
  echo ""
  echo "check-all: commit $COMMIT$([ -n "$DIRTY" ] && echo ' (with uncommitted changes)')"
  cat "$SUMMARY"
  echo "check-all: total $(($(date +%s) - STARTED))s"
}

# step NAME LOGNAME COMMAND... : run it, keep the output in a log, read its own exit code.
step() {
  name="$1"
  log="$WORK/$2.log"
  shift 2
  echo "check-all: $name ..."
  t0="$(date +%s)"
  "$@" >"$log" 2>&1
  code=$?
  secs=$(($(date +%s) - t0))
  # Test counts, when the tool prints them: Vitest "Tests  247 passed (247)", Playwright "79 passed (1.2m)".
  counts="$(sed "s/$(printf '\033')\[[0-9;]*m//g" "$log" | grep -E '^ *(Tests  |[0-9]+ (passed|failed|skipped|flaky))' | tr -s ' ' | tr '\n' ';')"
  if [ "$code" -ne 0 ]; then
    echo "  FAIL  $name (exit $code, ${secs}s) $counts" >>"$SUMMARY"
    echo "---- last lines of $log ----"
    tail -n 60 "$log"
    finish
    echo "check-all: FAILED at $name. Nothing after it ran."
    exit 1
  fi
  echo "  ok    $name (exit 0, ${secs}s) $counts" >>"$SUMMARY"
}

types_in_sync() {
  before="$WORK/db-types.before"
  cp src/lib/db-types.ts "$before" || return 1
  npm run gen:types || return 1
  cmp "$before" src/lib/db-types.ts || {
    echo "src/lib/db-types.ts was out of date. It has been regenerated: commit it."
    return 1
  }
}

step "lint" lint npm run lint
step "type check" typecheck npm run typecheck
step "generated types in sync" gentypes types_in_sync
step "production build" build npm run build
step "unit tests, today" unit npm run test:unit
step "unit tests, clock at 2027-01-01" unit-2027-01-01 env CC_TEST_NOW=2027-01-01 npm run test:unit
step "unit tests, clock at 2027-03-15" unit-2027-03-15 env CC_TEST_NOW=2027-03-15 npm run test:unit
step "browser tests" e2e npm run test:e2e

finish
echo "check-all: ALL PASSED"
rm -rf "$WORK"
exit 0
