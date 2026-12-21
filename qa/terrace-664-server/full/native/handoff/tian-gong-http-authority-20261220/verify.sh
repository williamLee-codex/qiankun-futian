#!/usr/bin/env bash
# Isolated PostgreSQL 17 proof for the 664 HTTP authority. Installs the approved
# native chain in the same order as verify-full.sh, then runs the exact
# statements the route issues. Nothing leaves loopback.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
base="$(cd "$here/../../.." && pwd)"           # .../full
hand="$base/native/handoff"
dir="$hand/release-preflight/source/artifacts/api-server/docs/sql/terrace"
name="terrace-authority-$$"
cleanup(){ docker rm -f "$name" >/dev/null 2>&1 </dev/null || true; }
trap cleanup EXIT
docker run -d --name "$name" -e POSTGRES_PASSWORD=proof -e POSTGRES_AUTH=trust \
  postgres:17-alpine >/dev/null
for _ in $(seq 1 60); do docker exec "$name" pg_isready -h 127.0.0.1 -U postgres >/dev/null 2>&1 && break; sleep 1; done
q(){ docker exec -i "$name" psql -X -h 127.0.0.1 -U postgres -d postgres -v ON_ERROR_STOP=1 -qAt "$@"; }
f(){ docker exec -i "$name" psql -X -h 127.0.0.1 -U postgres -d postgres -v ON_ERROR_STOP=1 -qAt -f - ; }
fm(){ { echo "SET farm_v2.terrace_isolated='synthetic-proof-only';"; cat; } | f ; }
q -c 'CREATE ROLE anon; CREATE ROLE authenticated;'
fm < "$dir/terrace-progression.sql" >/dev/null
fm < "$dir/terrace-treasure-display.sql" >/dev/null
fm < "$dir/terrace-auto-hits.sql" >/dev/null
fm < "$hand/tian-gong-law-20261214/terrace-law.sql" >/dev/null
fm < "$dir/terrace-events.sql" >/dev/null
echo "== guard: the shop refuses a non-isolated database"
if f < "$dir/terrace-fruit-shop.sql" >/tmp/fruit-guard.log 2>&1; then echo "FAIL fruit guard"; exit 90; fi
grep -q TERRACE_SHOP_SYNTHETIC_ONLY /tmp/fruit-guard.log || { echo "FAIL fruit guard marker"; exit 90; }
fm < "$dir/terrace-fruit-shop.sql" >/dev/null
fm < "$hand/tian-gong-talismans-shop-20261214/install.sql" >/dev/null
# The native inventory subset is applied exactly as verify-full.sh does.
f < "$hand/release-preflight/source/lib/db/migrations/0002_farm_v2_game_baseline.sql" >/dev/null
sed '/^create or replace function/,$d' "$hand/release-preflight/source/artifacts/api-server/docs/sql/farm-v2-signin-consumables.sql" > /tmp/native-inventory.sql
f < /tmp/native-inventory.sql >/dev/null
fm < "$hand/tian-gong-talismans-native-bag-20261214/install-native.sql" >/dev/null
fm < "$hand/tian-gong-talismans-mark-20261214/install-combined.sql" >/dev/null
fm < "$hand/tian-gong-talismans-final-hits-20261214/install.sql" >/dev/null
fm < "$hand/tian-gong-talismans-fruit-approved-20261214/install-fruit.sql" >/dev/null
fm < "$hand/tian-gong-talismans-events-approved-20261214/install-combined.sql" >/dev/null
fm < "$hand/tian-gong-talismans-fruit-mixed-approved-20261214/install-mixed.sql" >/dev/null
echo "== approved chain installed"

echo "== 敲擊 / 靈符 / 天道事件 contract"
fm < "$here/contract.sql" | tee /tmp/authority-contract.log | grep -q TERRACE_AUTHORITY_CONTRACT_OK \
  || { cat /tmp/authority-contract.log; exit 92; }

echo "== concurrency: one request id from two connections settles once"
q -c "INSERT INTO farm_v2_terrace.week_runs(team_id,week_key,scenes,sealed,layer,effective_progress)
      VALUES('62000000-0000-4000-8000-000000000001','2026-12-14',
      ARRAY[1,2,3,4,5,6,7,8,9,10,11,12]::smallint[],true,1,0);
      INSERT INTO farm_v2_terrace.obstacles(team_id,week_key,layer,slot,material)
      SELECT '62000000-0000-4000-8000-000000000001','2026-12-14',1,slot,'soil' FROM generate_series(1,10) slot;" >/dev/null
q -c "select farm_v2_terrace.law_join_at('62000000-0000-4000-8000-000000000001','62000000-0000-4000-8000-000000000002','2026-12-14 09:00+08')" >/dev/null
race="select farm_v2_terrace.hit_at('62000000-0000-4000-8000-000000000001','62000000-0000-4000-8000-000000000002','62000000-0000-4000-8000-000000000101'::uuid,1,1,'2026-12-14 09:05+08')"
for _ in 1 2; do (docker exec -i "$name" psql -X -h 127.0.0.1 -U postgres -d postgres -qAt -c "$race" >/tmp/race-$_.json 2>&1) & done
wait
if ! cmp -s /tmp/race-1.json /tmp/race-2.json; then echo "FAIL race replies differ"; cat /tmp/race-1.json /tmp/race-2.json; exit 93; fi
rows=$(q -c "select count(*) from farm_v2_terrace.hit_log where request_id='62000000-0000-4000-8000-000000000101'")
[[ "$rows" == "1" ]] || { echo "FAIL race wrote $rows rows"; exit 93; }
echo "== 共工神石: closed without the commit candidate, then proven with it"
fm < "$here/gonggong.sql" | tee /tmp/gonggong.log | grep -q TERRACE_GONGGONG_CONTRACT_OK \
  || { cat /tmp/gonggong.log; exit 94; }
echo "== 天道事件獎勵入帳 + 共工正式 provider"
fm < "$here/event-grant.sql" >/dev/null
q -c "DROP FUNCTION farm_v2_terrace.resolve_gonggong_commit_authority_v1(uuid,text,uuid,date,timestamp with time zone)" >/dev/null
fm < "$here/gonggong-provider.sql" >/dev/null
fm < "$here/phase2.sql" | tee /tmp/phase2.log | grep -q TERRACE_PHASE2_CONTRACT_OK \
  || { cat /tmp/phase2.log; exit 95; }
echo "== 自動開荒正式權益與 1/6 分布"
fm < "$here/auto-hunt.sql" >/dev/null
fm < "$here/phase3.sql" | tee /tmp/phase3.log | grep -q TERRACE_PHASE3_CONTRACT_OK \
  || { cat /tmp/phase3.log; exit 96; }
echo "== candidate preflight: every migration refuses an unprepared database"
q -c "DROP DATABASE IF EXISTS preflight" >/dev/null
q -c "CREATE DATABASE preflight" >/dev/null
cand="$(cd "$here/../../../../../../docs/sql/candidates" && pwd)"
shopt -s nullglob
files=("$cand"/*.candidate.sql)
[ "${#files[@]}" -ge 5 ] || { echo "EXPECTED_AT_LEAST_5_CANDIDATES_GOT_${#files[@]}"; exit 97; }
for f in "${files[@]}"; do
  if docker exec -i "$name" psql -X -h 127.0.0.1 -U postgres -d preflight -v ON_ERROR_STOP=1 -q -f - <"$f" >/dev/null 2>&1
  then echo "UNEXPECTED_INSTALL: $(basename "$f")"; exit 97; fi
done
echo "== candidate order documented: 0001 -> 0002 -> 0004 -> 0005 -> 0003"
echo "TERRACE_AUTHORITY_ALL_OK"
