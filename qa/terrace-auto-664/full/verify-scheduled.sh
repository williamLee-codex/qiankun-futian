#!/usr/bin/env bash
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
base="$here/native"
daily="$base/handoff/auto-daily-transaction-20261214"
p="${TERRACE_PG_PREFIX:-$base/../farm-v2-click-latency/pg17-pkg/prefix/usr}"
bin="$p/lib/postgresql/17/bin"
tmp="$(mktemp -d /tmp/terrace-display-proof.XXXXXXXX)"
bridge=""
cleanup(){ if [[ -n "$bridge" ]]; then kill -TERM "$bridge" 2>/dev/null || true; wait "$bridge" 2>/dev/null || true; fi; "$bin/pg_ctl" -D "$tmp" -m fast -w stop >/dev/null 2>&1 || true; rm -rf -- "$tmp"; }
trap cleanup EXIT
unset DATABASE_URL PGHOST PGDATABASE PGUSER PGPASSWORD PGSERVICE PGSERVICEFILE PGOPTIONS
"$bin/initdb" -L "$p/share/postgresql/17" -D "$tmp" -A trust -U postgres --no-sync --wal-segsize=1 >/dev/null
port="$(python3 -c 'import socket;s=socket.socket();s.bind(("127.0.0.1",0));print(s.getsockname()[1]);s.close()')"
"$bin/pg_ctl" -D "$tmp" -l "$tmp/server.log" -w -o "-c listen_addresses=127.0.0.1 -c max_wal_size=5MB -c min_wal_size=2MB -c fsync=off -c unix_socket_directories= -p $port" start >/dev/null || { cat "$tmp/server.log"; exit 1; }
q(){ "$bin/psql" -X -h 127.0.0.1 -p "$port" -U postgres -d postgres -v ON_ERROR_STOP=1 -qAt "$@"; }
q -c 'CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE terrace_auto_picker_qa NOLOGIN; CREATE ROLE anonymous_probe NOLOGIN;'
dir="$base/handoff/release-preflight/source/artifacts/api-server/docs/sql/terrace"
mode="SET farm_v2.terrace_isolated='synthetic-proof-only'"
q -c "$mode" -f "$dir/terrace-progression.sql"
q -c "$mode" -f "$dir/terrace-treasure-display.sql"
q -c "$mode" -f "$dir/terrace-auto-hits.sql"
q -c "$mode" -f "$base/handoff/tian-gong-law-20261214/terrace-law.sql"
if [[ -f "$dir/terrace-fruit-shop.sql" ]]; then
 if q -f "$dir/terrace-fruit-shop.sql" >"$tmp/shop-guard.log" 2>&1; then exit 90; fi
 grep -q TERRACE_SHOP_SYNTHETIC_ONLY "$tmp/shop-guard.log"
 q -c "$mode" -f "$dir/terrace-fruit-shop.sql"
fi
q -c "$mode" -f "$dir/terrace-events.sql" -f "$dir/terrace-hud.sql"
q -c "$mode" -f "$base/handoff/final-four-rank-20261214/terrace-ranking.sql"
q -c "$mode" -f "$base/handoff/tian-gong-law-20261214/terrace-law-endpoints.sql"
# Apply the exact checked-in native inventory schema subset only to this disposable database.
q -f "$base/handoff/release-preflight/source/lib/db/migrations/0002_farm_v2_game_baseline.sql"
sed '/^create or replace function/,$d' "$base/handoff/release-preflight/source/artifacts/api-server/docs/sql/farm-v2-signin-consumables.sql" > "$tmp/native-inventory.sql"
q -f "$tmp/native-inventory.sql"
if [[ -f "$dir/terrace-periodic-shop.sql" ]]; then
 if q -f "$dir/terrace-periodic-shop.sql" >"$tmp/denied" 2>&1; then exit 91; fi
 grep -q TERRACE_PERIODIC_SHOP_SYNTHETIC_ONLY "$tmp/denied"
 q -c "$mode" -f "$dir/terrace-periodic-shop.sql"
fi
q -c "$mode" -f "$base/handoff/tian-gong-talismans-shop-20261214/install.sql"
q -c "$mode" -f "$base/handoff/tian-gong-talismans-native-bag-20261214/install-native.sql"
q -c "$mode" -f "$base/handoff/tian-gong-talismans-mark-20261214/install-combined.sql"
if true; then
 if q -f "$base/handoff/tian-gong-talismans-final-hits-20261214/install.sql" >"$tmp/unmarked.log" 2>&1; then exit 76; fi
 grep -q TERRACE_TIAN_HIT_APPROVED_SYNTHETIC_ONLY "$tmp/unmarked.log"
 q -c "$mode" -f "$base/handoff/tian-gong-talismans-final-hits-20261214/install.sql"
fi
q -c "$mode" -f "$base/handoff/tian-gong-talismans-fruit-approved-20261214/install-fruit.sql"   -f "$base/handoff/tian-gong-talismans-events-approved-20261214/install-combined.sql"
q -c "$mode" -f "$base/handoff/tian-gong-talismans-fruit-mixed-approved-20261214/install-mixed.sql"  -f "$base/handoff/tian-gong-talismans-event-final-20261214/expire-schema.sql"
if [[ "${1:-}" != expiry-red ]]; then q -c "$mode" -f "$base/handoff/tian-gong-talismans-final-integrated-20261214/member-expire.sql"; fi
q -c "$mode" -f "$base/handoff/tian-gong-talismans-final-integrated-20261214/dispatch.sql"
q -c "$mode" -f "$base/handoff/tian-gong-talismans-final-hits-20261214/proof.sql" -f "$base/handoff/tian-gong-talismans-final-integrated-20261214/proof.sql"

q -c "$mode" -f "$base/handoff/tian-gong-talismans-final-integrated-20261214/leave-proof.sql"

test -d "$here/base" && test -d "$here/atomic" && test -d "$here/buzhou" && test -d "$here/bag" && test -d "$here/rank"
q -c 'CREATE ROLE terrace_tap_worker_qa NOLOGIN; CREATE ROLE terrace_rank_break_reader_qa NOLOGIN; CREATE ROLE terrace_rank_break_settler_qa NOLOGIN;'
mode="$mode; SET terrace_chest.qa='disposable'"
q -c "$mode" -f "$here/base/break-native.sql"
python3 - "$here/atomic/chest-source.sql" >"$tmp/chest-joint.sql" <<'PY'
import sys
from pathlib import Path
s=Path(sys.argv[1]).read_text()
a="current_database()<>'terrace_chest_qa'"
assert s.count(a)==1
print(s.replace(a,"(current_database()<>'postgres' OR NOT terrace_spirit_qa.isolated())"))
PY
q -c "$mode" -f "$tmp/chest-joint.sql" -f "$here/atomic/atomic.sql" -f "$here/buzhou/buzhou.sql"
node --input-type=module - "$here" >"$tmp/auto-buzhou.sql" <<'JS'
import {readFile} from 'node:fs/promises';
const root=process.argv[2];
const {route}=await import(root+'/buzhou/buzhou-auto-overlay.mjs');
console.log(route(await readFile(root+'/native/handoff/tian-gong-law-20261214/terrace-law-endpoints.sql','utf8')));
JS
q -c "$mode" -f "$tmp/auto-buzhou.sql" -f "$here/bag/bag.sql" -f "$here/rank/rank.sql"
q -c "$mode" -f "$here/fixtures.sql"
export TERRACE_PG_MODULE="${TERRACE_PG_MODULE:-/workspace/scratch/96c087fb1d4b/farm-v2-click-latency/api/node_modules/.pnpm/pg@8.22.0/node_modules/pg}"
if [[ "${1:-}" != quota-red ]]; then
 if q -f "$here/ordinary-quota.sql" > "$tmp/seat-denied.log" 2>&1; then exit 96; fi
 grep -q TERRACE_ORDINARY_SEAT_QA_ONLY "$tmp/seat-denied.log"
 q -c "$mode" -f "$here/ordinary-quota.sql"
fi
q -c "$mode" -f "$here/quota-proof.sql"
q -c "$mode" -f "$here/quota-race-fixture.sql"
if [[ "${1:-}" != progress-red ]]; then
 if q -f "$here/progression.sql" > "$tmp/progress-denied.log" 2>&1; then exit 96; fi
 grep -q TERRACE_PROGRESS_QA_ONLY "$tmp/progress-denied.log"
 q -c "$mode" -f "$here/progression.sql"
fi
q -c "$mode" -f "$here/progression-proof.sql"
q -c "$mode" -f "$here/progression-race-fixture.sql"
q -c "$mode" -f "$here/authority-ddl-test.sql" -f "$here/authority-0125.sql" -f "$here/authority-friends.sql"
if [[ "${1:-}" != authority-red ]]; then
 if q -f "$here/power-authority.sql" > "$tmp/authority-denied.log" 2>&1; then exit 96; fi
 grep -q TERRACE_POWER_AUTHORITY_QA_ONLY "$tmp/authority-denied.log"
 q -c "$mode" -f "$here/power-authority.sql"
fi
q -c "$mode" -f "$here/power-authority-proof.sql"
if [[ "${1:-}" != mod-red ]]; then
 if q -f "$here/damage-modifiers.sql" > "$tmp/mod-denied.log" 2>&1; then exit 96; fi
 grep -q TERRACE_DAMAGE_MODIFIER_QA_ONLY "$tmp/mod-denied.log"
 q -c "$mode" -f "$here/damage-modifiers.sql"
fi
q -c "$mode" -f "$here/modifier-proof.sql"
if [[ "${1:-}" != cross-red ]]; then
 if q -f "$here/cross-effects.sql" > "$tmp/cross-denied.log" 2>&1; then exit 97; fi
 grep -q TERRACE_CROSS_EFFECTS_QA_ONLY "$tmp/cross-denied.log"
 q -c "$mode" -f "$here/cross-effects.sql"
fi
q -c "$mode" -f "$here/cross-effects-proof.sql"
if [[ "${1:-}" != t02-red ]]; then
 if q -f "$here/t02.sql" > "$tmp/t02-denied.log" 2>&1; then exit 98; fi
 grep -q TERRACE_T02_QA_ONLY "$tmp/t02-denied.log"
 q -c "$mode" -f "$here/t02.sql"
fi
q -c "$mode" -f "$here/t02-proof.sql"
if [[ "${1:-}" != team-red ]]; then
 if q -f "$here/team-score.sql" > "$tmp/team-denied.log" 2>&1; then exit 99; fi
 grep -q TERRACE_TEAM_RANK_QA_ONLY "$tmp/team-denied.log"
 q -c "$mode" -f "$here/team-score.sql"
fi
q -c "$mode" -f "$here/team-score-proof.sql"
if [[ "${1:-}" != late-red ]]; then
 if q -f "$here/late-rank.sql" > "$tmp/late-denied.log" 2>&1; then exit 99; fi
 grep -q TERRACE_LATE_RANK_QA_ONLY "$tmp/late-denied.log"
 q -c "$mode" -f "$here/late-rank.sql"
fi
q -c "$mode" -f "$here/late-rank-proof.sql"
if [[ "${1:-}" != source-red ]]; then
 if q -f "$here/sourced-rules.sql" > "$tmp/source-denied.log" 2>&1; then exit 99; fi
 grep -q TERRACE_SOURCED_RULES_QA_ONLY "$tmp/source-denied.log"
 q -c "$mode" -f "$here/sourced-rules.sql"
fi
q -c "$mode" -f "$here/sourced-rules-proof.sql"
if q -f "$here/shared-grid.sql" > "$tmp/grid-denied.log" 2>&1; then exit 99; fi
grep -q TERRACE_SHARED_GRID_QA_ONLY "$tmp/grid-denied.log"
q -c "$mode" -f "$here/shared-grid.sql" -f "$here/shared-grid-proof.sql"

cp /dev/null "$tmp/slots-denied.log"
if q -f "$here/../slot-664-overlay.sql" >"$tmp/slots-denied.log" 2>&1; then exit 88; fi
grep -q TERRACE_664_SLOTS_DISPOSABLE_ONLY "$tmp/slots-denied.log"
q -c "$mode" -f "$here/../slot-664-overlay.sql" -f "$here/../slot-664-proof.sql"

if q -c "$mode" -f "$here/../slot-664-route-proof.sql" > "$tmp/route-red.log" 2>&1; then exit 89; fi
grep -q ROUTE_SLOT119_MANUAL "$tmp/route-red.log"
if q -f "$here/../slot-664-route-overlay.sql" >"$tmp/route-denied.log" 2>&1; then exit 87; fi
grep -q TERRACE_664_ROUTES_DISPOSABLE_ONLY "$tmp/route-denied.log"
q -c "$mode" -f "$here/../slot-664-route-overlay.sql" -f "$here/../slot-664-route-proof.sql"

if q -c "$mode" -f "$here/../personal-proof.sql" >"$tmp/personal-red.log" 2>&1; then exit 86; fi
grep -q PERSONAL_STONE_NEEDED "$tmp/personal-red.log"
if [[ "${1:-}" == red ]]; then grep PERSONAL_STONE_NEEDED "$tmp/personal-red.log"; exit 0; fi
if q -f "$here/../personal-664.sql" >"$tmp/personal-denial.log" 2>&1; then exit 85; fi
grep -q TERRACE_PERSONAL_664_QA_ONLY "$tmp/personal-denial.log"
q -c "$mode" -f "$here/../personal-664.sql" -f "$here/../personal-proof.sql"

q -c "$mode" -f "$here/../personal-race.sql"
q -c "$mode" -c "SET application_name='personal664writer'; BEGIN; SELECT terrace_personal_v2_qa.open_write('2027-07-12'); SELECT pg_sleep(3); COMMIT;" >"$tmp/personal-writer.log" 2>&1 &
writer=$!
wait_for(){
 for i in $(seq 1 35); do if [[ "$(q -c "$1")" == t ]]; then return 0; fi; sleep .05; done
 return 1
}
wait_for "SELECT EXISTS(SELECT FROM pg_stat_activity WHERE application_name='personal664writer' AND wait_event='PgSleep')"
q -c "$mode" -c "SET application_name='personal664closer'; SELECT terrace_personal_v2_qa.close_week('2027-07-12','2027-07-19 05:00+08')->>'status';" >"$tmp/personal-closer.log" 2>&1 &
closer=$!
wait_for "SELECT EXISTS(SELECT FROM pg_stat_activity WHERE application_name='personal664closer' AND wait_event='advisory')"
wait "$writer"
wait "$closer"
grep -qx test_settled "$tmp/personal-closer.log"
echo "PASS: real concurrent leaderboard close waited for an in-flight week writer"

q -c "$mode" -f "$here/../legacy-daily.sql" -f "$here/../legacy-picker.sql"
if q -c "$mode" -f "$here/../scheduled-proof.sql" >"$tmp/auto-red.log" 2>&1; then exit 84; fi
grep -q AUTO_664_LEGACY_PLAN_REJECTED "$tmp/auto-red.log"
if [[ "${1:-}" == auto-red ]]; then grep AUTO_664_LEGACY_PLAN_REJECTED "$tmp/auto-red.log"; exit 0; fi
if q -f "$here/../scheduled-664.sql" >"$tmp/auto-deny.log" 2>&1; then exit 83; fi
grep -q TERRACE_664_AUTO_QA_ONLY "$tmp/auto-deny.log"
q -c "$mode" -f "$here/../scheduled-664.sql" -f "$here/../scheduled-proof.sql"

q -c "$mode" -f "$here/../scheduled-race.sql"
race_day=2027-08-02
race_team=13720000-0000-4000-8000-000000000001
race_actor=13720000-0000-4000-8000-000000000002
race_call="SELECT terrace_auto_664_qa.run_at('$race_team','$race_actor','$race_day',ARRAY['ambient-01','ambient-02','ambient-03'],'$race_day 08:00+08')"
q -c "$mode" -c "SET application_name='auto664workerA'; BEGIN; SELECT 1 FROM farm_v2_terrace.week_runs WHERE team_id='$race_team' FOR UPDATE; SELECT pg_sleep(3); $race_call; COMMIT;" >"$tmp/auto-race-a.log" 2>&1 &
writer=$!
wait_for "SELECT EXISTS(SELECT FROM pg_stat_activity WHERE application_name='auto664workerA' AND wait_event='PgSleep')"
q -c "$mode" -c "SET application_name='auto664workerB'; $race_call;" >"$tmp/auto-race-b.log" 2>&1 &
replayer=$!
wait_for "SELECT EXISTS(SELECT FROM pg_stat_activity WHERE application_name='auto664workerB' AND wait_event_type='Lock')"
wait "$writer"
wait "$replayer"
grep '^{' "$tmp/auto-race-a.log" >"$tmp/auto-race-a.json"
grep '^{' "$tmp/auto-race-b.log" >"$tmp/auto-race-b.json"
cmp "$tmp/auto-race-a.json" "$tmp/auto-race-b.json"
python3 - "$tmp/auto-race-a.json" <<'QA_JSON'
import json,sys
r=json.load(open(sys.argv[1])); assert r["status"]=="ok" and [x["slot"] for x in r["hits"]]==[7,7,7], r
QA_JSON
test "$(q -c "SELECT (SELECT count(*) FROM terrace_auto_664_qa.runs WHERE team_id='$race_team')||','||(SELECT count(*) FROM terrace_spirit_qa.hit WHERE team_id='$race_team' AND source='mark')||','||(SELECT count(*) FROM farm_v2_terrace.event_interactions WHERE team_id='$race_team')")" = '1,3,3'
echo "PASS: two concurrent workers share one immutable daily receipt, choose the highest legal slot and consume only three taps/three interactions"
