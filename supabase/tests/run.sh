#!/usr/bin/env bash
# Runs the Phase 0 migration and its tests against a throwaway local Postgres (15+).
# Needs initdb, pg_ctl and psql on PATH (or set PG_BIN). Touches nothing outside a temp folder.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
bin="${PG_BIN:-$(dirname "$(command -v pg_ctl || ls /usr/lib/postgresql/*/bin/pg_ctl | tail -1)")}"
tmp="$(mktemp -d)"
port="${PGTEST_PORT:-54329}"
run() { if [ "$(id -u)" = 0 ]; then su postgres -s /bin/sh -c "$*"; else sh -c "$*"; fi; }
[ "$(id -u)" = 0 ] && chown postgres "$tmp"
cleanup() { run "'$bin/pg_ctl' -D '$tmp/db' -m immediate stop" >/dev/null 2>&1 || true; rm -rf "$tmp"; }
trap cleanup EXIT
run "'$bin/initdb' -D '$tmp/db' -A trust -U postgres" >/dev/null
run "'$bin/pg_ctl' -D '$tmp/db' -o '-p $port -k $tmp -c listen_addresses=' -w start" >/dev/null
psql=("$bin/psql" -h "$tmp" -p "$port" -U postgres -d postgres -q -v ON_ERROR_STOP=1)
"${psql[@]}" -f "$here/auth_stub.sql"
for m in "$here"/../migrations/*.sql; do "${psql[@]}" -f "$m"; done
"${psql[@]}" -f "$here/phase0_test.sql"
