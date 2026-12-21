#!/usr/bin/env bash
# W51 補結算：以原始 rank_cycle_bounds / run_rank_settlement_tick 驗證邊界。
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
ok(){ [ "$1" = "$2" ] || { echo "RANK_BACKFILL_FAIL: $3 (got '$1' want '$2')"; exit 90; }; }
q < "$here/original-ranks.sql" >/dev/null

seed(){ q -c "INSERT INTO farm_v2_rank.periods(kind,cycle_key,starts_at,ends_at,finalized_at)
 SELECT 'week',b.cycle_key,b.starts_at,b.ends_at,b.ends_at
 FROM generate_series(timestamptz '2026-01-05 12:00+08', timestamptz '2026-12-07 12:00+08', interval '7 days') d,
 LATERAL farm_v2_rank.rank_cycle_bounds('week',d) b ON CONFLICT DO NOTHING;
" >/dev/null; }

# A. 原始函式：p_at = 官方 ends_at，W51 完成結算，W52／賽季只登記不結算。
seed
q -v week=2026-W51 -v commit=1 -c "set farm_v2.rank_backfill_apply='yes'" -f "$tool" >/tmp/a.log 2>&1
ok "$(q -c "select tick_at = timestamptz '2026-12-21 05:00:00+08' from farm_v2_rank.test_calls order by at desc limit 1")" "t" "tick uses the official ends_at exactly"
ok "$(q -c "select count(*) from farm_v2_rank.periods where kind='week' and cycle_key='2026-W51' and finalized_at is not null")" "1" "W51 is finalized"
ok "$(q -c "select count(*) from farm_v2_rank.periods where kind='week' and cycle_key='2026-W52' and finalized_at is null")" "1" "W52 is registered but not finalized"
ok "$(q -c "select count(*) from farm_v2_rank.periods where kind='season'")" "0" "season settlement untouched"
ok "$(q -c "select count(*) from farm_v2_rank.periods where kind='season' and finalized_at is not null")" "0" "no season is finalized"
ok "$(q -c "select week_end = timestamptz '2026-12-21 05:00:00+08' from farm_v2_rank.backfill_log where week_key='2026-W51'")" "t" "record stores the official week end"

# B. 越界保護：若賽季也被結算，整筆中止且不留紀錄。
q -c "delete from farm_v2_rank.backfill_log; update farm_v2_rank.periods set finalized_at=null where kind='week' and cycle_key='2026-W50';" >/dev/null
if q -v week=2026-W51 -v commit=1 -c "set farm_v2.rank_backfill_apply='yes'" -f "$tool" >/tmp/b.log 2>&1; then
  echo "RANK_BACKFILL_FAIL: cross-cycle settlement was not stopped"; exit 90; fi
grep -q "RANK_BACKFILL_CROSS_CYCLE_FINALIZED" /tmp/b.log || { echo "RANK_BACKFILL_FAIL: no cross-cycle guard"; exit 90; }
ok "$(q -c "select count(*) from farm_v2_rank.backfill_log")" "0" "cross-cycle abort writes nothing"
ok "$(q -c "select count(*) from farm_v2_rank.periods where cycle_key='2026-W50' and finalized_at is not null")" "0" "foreign week finalize rolled back"

# C. 防重：同週第二次跳過。
q -c "update farm_v2_rank.periods set finalized_at=ends_at where kind='week' and cycle_key='2026-W50';" >/dev/null
q -v week=2026-W51 -v commit=1 -c "set farm_v2.rank_backfill_apply='yes'" -f "$tool" >/tmp/c.log 2>&1
q -v week=2026-W51 -v commit=1 -c "set farm_v2.rank_backfill_apply='yes'" -f "$tool" >/tmp/c2.log 2>&1
grep -q "RANK_BACKFILL_SKIP week=2026-W51" /tmp/c2.log || { echo "RANK_BACKFILL_FAIL: no skip"; exit 90; }
ok "$(q -c "select count(*) from farm_v2_rank.backfill_log")" "1" "second run never duplicates"

# D. pending_source 不寫紀錄，可重試。
q -c "delete from farm_v2_rank.backfill_log; delete from farm_v2_rank.periods where cycle_key='2026-W52'; insert into farm_v2_rank.test_finalize_fail values('2026-W51'); update farm_v2_rank.periods set finalized_at=null where kind='week' and cycle_key='2026-W51';" >/dev/null
q -v week=2026-W51 -v commit=1 -c "set farm_v2.rank_backfill_apply='yes'" -f "$tool" >/tmp/d.log 2>&1
grep -q "reason=pending_source" /tmp/d.log || { echo "RANK_BACKFILL_FAIL: pending_source not reported"; exit 90; }
ok "$(q -c "select count(*) from farm_v2_rank.backfill_log")" "0" "pending_source stays retryable"
echo "RANK_BACKFILL_ALL_OK"
