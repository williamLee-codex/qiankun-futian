#!/usr/bin/env bash
# Disposable PostgreSQL 17 proof for 建隊加入. Runs only against a throwaway
# container on loopback; it never touches a shared or production database.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
base="$here/../release-preflight/source/artifacts/api-server/docs/sql/terrace"
name="terrace-team-join-proof-$$"
port="$(python3 -c 'import socket;s=socket.socket();s.bind(("127.0.0.1",0));print(s.getsockname()[1]);s.close()')"
cleanup(){ docker rm -f "$name" >/dev/null 2>&1 </dev/null || true; }
trap cleanup EXIT
docker run -d --name "$name" -e POSTGRES_PASSWORD=proof -e POSTGRES_HOST_AUTH_METHOD=trust \
  -p "127.0.0.1:$port:5432" postgres:17-alpine >/dev/null
for _ in $(seq 1 60); do
  docker exec "$name" pg_isready -h 127.0.0.1 -U postgres >/dev/null 2>&1 && break
  sleep 1
done
q(){ docker exec -i "$name" psql -X -h 127.0.0.1 -U postgres -d postgres -v ON_ERROR_STOP=1 -qAt "$@"; }
f(){ docker exec -i "$name" psql -X -h 127.0.0.1 -U postgres -d postgres -v ON_ERROR_STOP=1 -qAt -f - ; }
fm(){ { echo "SET farm_v2.terrace_isolated='synthetic-proof-only';"; cat; } | f ; }
mode="SET farm_v2.terrace_isolated='synthetic-proof-only'"

q -c 'CREATE ROLE anon; CREATE ROLE authenticated;'
fm < "$base/terrace-progression.sql" >/dev/null
fm < "$here/../tian-gong-law-20261214/terrace-law.sql" >/dev/null

echo "== guard: install refuses a non-isolated database"
if f < "$here/install.sql" >/tmp/join-guard.log 2>&1; then echo "FAIL guard"; exit 90; fi
grep -q TERRACE_TEAM_JOIN_SYNTHETIC_ONLY /tmp/join-guard.log || { echo "FAIL guard marker"; exit 90; }

echo "== install"
fm < "$here/install.sql" >/dev/null

echo "== permission: browser roles cannot run or read the transaction"
for role in anon authenticated; do
  if q -c "SET ROLE $role; SELECT farm_v2_terrace.team_join_request_at('11111111-1111-4111-8111-111111111111','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','p-1',now());" >/dev/null 2>&1; then
    echo "FAIL $role executed the join"; exit 91; fi
  if q -c "SET ROLE $role; SELECT count(*) FROM farm_v2_terrace.team_join_receipts;" >/dev/null 2>&1; then
    echo "FAIL $role read the receipts"; exit 91; fi
done

echo "== contract"
fm < "$here/proof.sql" | tee /tmp/join-proof.log | grep -q TERRACE_TEAM_JOIN_PROOF_OK || { cat /tmp/join-proof.log; exit 92; }

echo "== rollback: an uncommitted join leaves nothing behind"
q -c "$mode" -c "BEGIN; SELECT farm_v2_terrace.team_join_request_at('11111111-1111-4111-8111-111111111111','eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee','rollback-1','2026-12-15 12:00:00+08'); ROLLBACK;"
left=$(q -c "SELECT (SELECT count(*) FROM farm_v2_terrace.members WHERE actor_id='eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee')
  +(SELECT count(*) FROM farm_v2_terrace.law_seats WHERE occupant='eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee')
  +(SELECT count(*) FROM farm_v2_terrace.team_join_receipts WHERE actor_id='eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee');")
[[ "$left" == "0" ]] || { echo "FAIL rollback left $left rows"; exit 93; }

echo "== concurrency: the same request id sent twice settles once"
q -c "$mode" -c "BEGIN; SELECT farm_v2_terrace.team_join_request_at('11111111-1111-4111-8111-111111111111','12121212-1212-4212-8212-121212121212','conc-1','2026-12-15 12:00:00+08'); SELECT pg_sleep(3); COMMIT;" >/tmp/join-c1.log 2>&1 </dev/null &
first=$!
sleep 1
second=$(q -c "$mode" -c "SELECT farm_v2_terrace.team_join_request_at('11111111-1111-4111-8111-111111111111','12121212-1212-4212-8212-121212121212','conc-1','2026-12-15 12:00:00+08');")
wait $first
rows=$(q -c "SELECT (SELECT count(*) FROM farm_v2_terrace.members WHERE actor_id='12121212-1212-4212-8212-121212121212')
  || '/' || (SELECT count(*) FROM farm_v2_terrace.team_join_receipts WHERE actor_id='12121212-1212-4212-8212-121212121212');")
[[ "$rows" == "1/1" ]] || { echo "FAIL concurrency same id left $rows"; exit 94; }
first_seat="$(grep -o '"seat": [0-9]*' /tmp/join-c1.log | head -1)"
second_seat="$(grep -o '"seat": [0-9]*' <<<"$second" | head -1)"
[[ -n "$first_seat" && "$first_seat" == "$second_seat" ]] || { echo "FAIL concurrent replay seat: $first_seat vs $second_seat"; exit 94; }

echo "== concurrency: two request ids race, one seat is taken"
q -c "$mode" -c "BEGIN; SELECT farm_v2_terrace.team_join_request_at('11111111-1111-4111-8111-111111111111','13131313-1313-4313-8313-131313131313','race-1','2026-12-15 12:00:00+08'); SELECT pg_sleep(3); COMMIT;" >/tmp/join-r1.log 2>&1 </dev/null &
first=$!
sleep 1
second=$(q -c "$mode" -c "SELECT farm_v2_terrace.team_join_request_at('11111111-1111-4111-8111-111111111111','13131313-1313-4313-8313-131313131313','race-2','2026-12-15 12:00:00+08');")
wait $first
rows=$(q -c "SELECT (SELECT count(*) FROM farm_v2_terrace.members WHERE actor_id='13131313-1313-4313-8313-131313131313')
  || '/' || (SELECT count(*) FROM farm_v2_terrace.law_seats WHERE occupant='13131313-1313-4313-8313-131313131313')
  || '/' || (SELECT count(*) FROM farm_v2_terrace.team_join_receipts WHERE actor_id='13131313-1313-4313-8313-131313131313');")
[[ "$rows" == "1/1/2" ]] || { echo "FAIL race left $rows"; exit 95; }
grep -q '"status": "already_joined"' <<<"$second" || { echo "FAIL race second answer: $second"; exit 95; }

echo "== http adapter: a stale week is refused before the join runs"
adapter(){ # $1 team $2 actor $3 request $4 requested week
  q -c "$mode" -c "select case when c.week_key <> '$4'::date
      then jsonb_build_object('status','unconfirmed','seat',null,'notice','')
      else farm_v2_terrace.team_join_request_at('$1'::uuid,'$2'::uuid,'$3','2026-12-15 12:00:00+08') end
    from farm_v2_terrace.clock_at('2026-12-15 12:00:00+08') c;"
}
stale="$(adapter 11111111-1111-4111-8111-111111111111 14141414-1414-4414-8414-141414141414 stale-1 2026-12-07)"
grep -q '"status": "unconfirmed"' <<<"$stale" || { echo "FAIL stale week: $stale"; exit 96; }
held=$(q -c "SELECT count(*) FROM farm_v2_terrace.members WHERE actor_id='14141414-1414-4414-8414-141414141414';")
[[ "$held" == "0" ]] || { echo "FAIL stale week joined"; exit 96; }
live="$(adapter 11111111-1111-4111-8111-111111111111 14141414-1414-4414-8414-141414141414 live-1 2026-12-14)"
grep -q '"status": "ok"' <<<"$live" || { echo "FAIL live week: $live"; exit 96; }

echo "TERRACE_TEAM_JOIN_VERIFY_OK"
