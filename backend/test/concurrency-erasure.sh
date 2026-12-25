#!/bin/sh
# Two sessions on a real Postgres: what PGlite cannot test (0011). Synthetic data only.
# Creates a throwaway cluster in a temp directory. Needs initdb/pg_ctl/psql (PG_BIN) and, when run
# as root, a "postgres" system user.  Usage: sh test/concurrency-erasure.sh
set -eu
PG_BIN=${PG_BIN:-/usr/lib/postgresql/16/bin}
HERE=$(cd "$(dirname "$0")/.." && pwd)
D=$(mktemp -d); mkdir "$D/sql"; cp "$HERE"/db/migrations/*.up.sql "$D/sql/"; chmod -R a+rwX "$D"
run() { if [ "$(id -u)" = 0 ]; then su postgres -c "$*"; else sh -c "$*"; fi; }
run "$PG_BIN/initdb -D $D/data -A trust >/dev/null"
run "$PG_BIN/pg_ctl -D $D/data -o '-k $D -c listen_addresses=' -l $D/log -w start >/dev/null"
trap 'run "$PG_BIN/pg_ctl -D $D/data -m immediate stop >/dev/null"; rm -rf "$D"' EXIT
export PGHOST="$D" PGUSER=postgres PGDATABASE=postgres
q() { psql -v ON_ERROR_STOP=1 -qtA "$@"; }
for f in "$D"/sql/*.up.sql; do q -f "$f" >/dev/null; done
q <<'SQL'
insert into app.tenants (id, slug, name) values ('10000000-0000-4000-8000-000000000001','tenant-a','A'), ('10000000-0000-4000-8000-000000000002','tenant-b','B');
insert into app.users (id, auth_issuer, auth_subject) values ('20000000-0000-4000-8000-000000000001','https://idp.example.test','one'), ('20000000-0000-4000-8000-000000000002','https://idp.example.test','two');
insert into app.memberships (id, tenant_id, user_id, role) values
 ('30000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','learner'),
 ('30000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000002','learner'),
 ('30000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000002','20000000-0000-4000-8000-000000000002','learner');
SQL
INSERT="insert into app.events (tenant_id, event_id, membership_id, device_id, device_sequence, event_type, course_id, occurred_at, schema_version) values ('10000000-0000-4000-8000-000000000001', gen_random_uuid(), '30000000-0000-4000-8000-000000000001', 'd', 1, 'session_started', 'c', now(), 1);"
ERASE() { echo "set role app_retention; select app.erase_member('$1', '$2');"; }
fail=0
check() { got=$(q -c "$2"); if [ "$got" = "$3" ]; then echo "ok - $1"; else echo "not ok - $1 (got $got, want $3)"; fail=1; fi; }

# 1. A write already in progress when erasure starts: erasure waits, then removes it.
q -c "begin; $INSERT select pg_sleep(2); commit;" >/dev/null & sleep 0.7
q -c "$(ERASE 10000000-0000-4000-8000-000000000001 30000000-0000-4000-8000-000000000001)" >/dev/null; wait
check "a write in progress does not survive erasure" "select count(*) from app.events" 0

# 2. A write that starts while erasure is running: it waits, then is refused.
q -c "update app.memberships set status = 'active' where false" >/dev/null
q -c "insert into app.users (id, auth_issuer, auth_subject) values ('20000000-0000-4000-8000-000000000003','https://idp.example.test','three'); insert into app.memberships (id, tenant_id, user_id, role) values ('30000000-0000-4000-8000-000000000004','10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000003','learner')"
LATE=$(echo "$INSERT" | sed 's/000000000001., .d./000000000004'"'"', '"'"'d'"'"'/')
q -c "begin; $(ERASE 10000000-0000-4000-8000-000000000001 30000000-0000-4000-8000-000000000004) select pg_sleep(2); commit;" >/dev/null & sleep 0.7
q -c "$LATE" >/dev/null 2>&1 || true; wait
check "a write during erasure does not survive it" "select count(*) from app.events" 0

# 3. One person erased from two tenants at the same moment: the identity is scrubbed.
q -c "begin; $(ERASE 10000000-0000-4000-8000-000000000001 30000000-0000-4000-8000-000000000002) select pg_sleep(2); commit;" >/dev/null & sleep 0.7
q -c "$(ERASE 10000000-0000-4000-8000-000000000002 30000000-0000-4000-8000-000000000003)" >/dev/null; wait
check "two erasures of one person scrub the identity" "select auth_subject like 'erased:%' from app.users where id = '20000000-0000-4000-8000-000000000002'" t
exit $fail
