#!/bin/sh
# The database adapter against a real Postgres. Creates a throwaway cluster in a temp directory with
# synthetic data. Needs initdb/pg_ctl/psql (PG_BIN) and, when run as root, a "postgres" system user.
# Usage: sh test/postgres-integration.sh
set -eu
PG_BIN=${PG_BIN:-/usr/lib/postgresql/16/bin}
HERE=$(cd "$(dirname "$0")/.." && pwd)
D=$(mktemp -d); mkdir "$D/sql"; cp "$HERE"/db/migrations/*.up.sql "$HERE"/server/login-role.sql "$D/sql/"; chmod -R a+rwX "$D"
run() { if [ "$(id -u)" = 0 ]; then su postgres -c "$*"; else sh -c "$*"; fi; }
run "$PG_BIN/initdb -D $D/data -A trust -U postgres >/dev/null"
run "$PG_BIN/pg_ctl -D $D/data -o '-k $D -c listen_addresses=' -l $D/log -w start >/dev/null"
trap 'run "$PG_BIN/pg_ctl -D $D/data -m immediate stop >/dev/null"; rm -rf "$D"' EXIT
export PGHOST="$D" PGUSER=postgres PGDATABASE=postgres
for f in "$D"/sql/0*.up.sql "$D"/sql/login-role.sql; do psql -v ON_ERROR_STOP=1 -qtA -f "$f" >/dev/null; done
cd "$HERE" && OLIB_PG_HOST="$D" node --test test/postgres/*.test.js
