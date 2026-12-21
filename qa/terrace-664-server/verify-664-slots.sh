#!/bin/bash
set -euo pipefail
p="${TERRACE_PG_PREFIX:?set extracted PostgreSQL 17 /usr prefix}"
src="${TERRACE_SLOT_SOURCE:?set directory containing unmodified terrace-progression.sql and break-native.sql}"
root="$(cd "$(dirname "$0")" && pwd)"
tmp="$(mktemp -d /tmp/terrace-664-qa.XXXXXX)"
bin="$p/lib/postgresql/17/bin"
cleanup(){ "$bin/pg_ctl" -D "$tmp" -m fast -w stop >/dev/null 2>&1 || true; rm -rf -- "$tmp"; }
trap cleanup EXIT
unset DATABASE_URL PGHOST PGDATABASE PGUSER PGPASSWORD PGSERVICE PGSERVICEFILE PGOPTIONS
"$bin/initdb" -L "$p/share/postgresql/17" -D "$tmp" -A trust -U postgres --no-sync >/dev/null
port="$(python3 -c 'import socket;s=socket.socket();s.bind(("127.0.0.1",0));print(s.getsockname()[1]);s.close()')"
"$bin/pg_ctl" -D "$tmp" -l "$tmp/server.log" -w -o "-c listen_addresses=127.0.0.1 -c fsync=off -c unix_socket_directories= -p $port" start >/dev/null
q(){ "$bin/psql" -X -h 127.0.0.1 -p "$port" -U postgres -d postgres -v ON_ERROR_STOP=1 -qAt "$@"; }
q -c 'CREATE ROLE anon; CREATE ROLE authenticated;'
mode="SET farm_v2.terrace_isolated='synthetic-proof-only'; SET terrace_chest.qa='disposable'"
q -c "$mode" -f "$src/terrace-progression.sql" -f "$src/break-native.sql"
if [[ "${1:-}" == red ]]; then
 q -c "$mode" -f "$root/slot-664-proof.sql"
 exit
fi
if q -f "$root/slot-664-overlay.sql" >"$tmp/deny.log" 2>&1; then exit 88; fi
grep -q TERRACE_664_SLOTS_DISPOSABLE_ONLY "$tmp/deny.log"
q -c "$mode" -f "$root/slot-664-overlay.sql" -f "$root/slot-664-proof.sql"
