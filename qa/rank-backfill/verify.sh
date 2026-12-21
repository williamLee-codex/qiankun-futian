#!/usr/bin/env bash
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"; repo="$(cd "$here/../.." && pwd)"
bin=/usr/lib/postgresql/17/bin; data=/tmp/pgrank-$$; port=55455
tool="$repo/docs/sql/candidates/tools/farm_v2_rank_backfill.sql"
cleanup(){ "$bin/pg_ctl" -D "$data" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$data"; }
trap cleanup EXIT
"$bin/initdb" -D "$data" -U postgres -A trust >/dev/null
"$bin/pg_ctl" -D "$data" -o "-p $port -k /tmp -c listen_addresses=127.0.0.1" -l /tmp/pgrank.log start >/dev/null
for _ in $(seq 1 40); do "$bin/pg_isready" -h 127.0.0.1 -p $port -U postgres >/dev/null 2>&1 && break; sleep 0.5; done
q(){ "$bin/psql" -X -h 127.0.0.1 -p $port -U postgres -d postgres -v ON_ERROR_STOP=1 -qAt "$@"; }
q < "$here/fixture.sql" >/dev/null
ok(){ [ "$1" = "$2" ] || { echo "RANK_BACKFILL_FAIL: $3 (got '$1' want '$2')"; exit 90; }; }

q -c "delete from farm_v2_rank.test_outcomes; insert into farm_v2_rank.test_outcomes values('week','2026-W51','finalized');" >/dev/null
q -v week=2026-W51 -f "$tool" >/tmp/prev.log 2>&1
ok "$(q -c "select count(*) from farm_v2_rank.test_calls")" "0" "preview must not run the tick"
ok "$(q -c "select count(*) from farm_v2_rank.backfill_log")" "0" "preview must not write a record"
grep -q "RANK_BACKFILL PREVIEW week=2026-W51" /tmp/prev.log || { echo "RANK_BACKFILL_FAIL: preview banner"; exit 90; }

q -v week=2026-W51 -v commit=1 -c "set farm_v2.rank_backfill_apply='yes'" -f "$tool" >/tmp/commit.log 2>&1
ok "$(q -c "select count(*) from farm_v2_rank.backfill_log where week_key='2026-W51'")" "1" "commit writes one record"
ok "$(q -c "select tick_at = timestamptz '2026-12-21 05:00:00+08' - interval '1 second' from farm_v2_rank.test_calls order by tick_at desc limit 1")" "t" "tick uses the official week end"
ok "$(q -c "select week_end = timestamptz '2026-12-21 05:00:00+08' from farm_v2_rank.backfill_log where week_key='2026-W51'")" "t" "record stores the official week end"

q -v week=2026-W51 -v commit=1 -c "set farm_v2.rank_backfill_apply='yes'" -f "$tool" >/tmp/again.log 2>&1
grep -q "RANK_BACKFILL_SKIP week=2026-W51" /tmp/again.log || { echo "RANK_BACKFILL_FAIL: no skip"; exit 90; }
ok "$(q -c "select count(*) from farm_v2_rank.backfill_log")" "1" "second run never duplicates"

q -c "delete from farm_v2_rank.backfill_log; delete from farm_v2_rank.test_outcomes;" >/dev/null
q -v week=2026-W52 -v commit=1 -c "set farm_v2.rank_backfill_apply='yes'" -f "$tool" >/tmp/zero.log 2>&1
grep -q "reason=no_steps" /tmp/zero.log || { echo "RANK_BACKFILL_FAIL: zero steps not reported"; exit 90; }
ok "$(q -c "select count(*) from farm_v2_rank.backfill_log")" "0" "zero steps writes nothing"
q -c "insert into farm_v2_rank.test_outcomes values('week','2026-W52','pending_source');" >/dev/null
q -v week=2026-W52 -v commit=1 -c "set farm_v2.rank_backfill_apply='yes'" -f "$tool" >/tmp/pending.log 2>&1
grep -q "reason=pending_source" /tmp/pending.log || { echo "RANK_BACKFILL_FAIL: pending_source not reported"; exit 90; }
ok "$(q -c "select count(*) from farm_v2_rank.backfill_log")" "0" "pending_source stays retryable"

q -c "delete from farm_v2_rank.test_outcomes; insert into farm_v2_rank.test_outcomes values('week','__raise__','finalized');" >/dev/null
if q -v week=2026-W52 -v commit=1 -c "set farm_v2.rank_backfill_apply='yes'" -f "$tool" >/tmp/raise.log 2>&1; then
  echo "RANK_BACKFILL_FAIL: expected the stub to raise"; exit 90; fi
ok "$(q -c "select count(*) from farm_v2_rank.backfill_log")" "0" "exception leaves no record"
echo "RANK_BACKFILL_ALL_OK"
