#!/usr/bin/env bash
# Two independent PostgreSQL connections, not a sequential replay.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"; repo="$(cd "$here/../.." && pwd)"
bin=/usr/lib/postgresql/17/bin; data=/tmp/pgconc-$$; port=55444
cleanup(){ "$bin/pg_ctl" -D "$data" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$data"; }
trap cleanup EXIT
"$bin/initdb" -D "$data" -U postgres -A trust >/dev/null
"$bin/pg_ctl" -D "$data" -o "-p $port -k /tmp -c listen_addresses=127.0.0.1" -l /tmp/pgconc.log start >/dev/null
for _ in $(seq 1 40); do "$bin/pg_isready" -h 127.0.0.1 -p $port -U postgres >/dev/null 2>&1 && break; sleep 0.5; done
q(){ "$bin/psql" -X -h 127.0.0.1 -p $port -U postgres -d postgres -v ON_ERROR_STOP=1 -qAt "$@"; }
q < "$here/fixture.sql" >/dev/null
sed -n "1,86p" "$repo/lib/db/migrations/0004_farm_v2_local_coin_bank.sql" | q >/dev/null
q < "$repo/docs/sql/candidates/0006_farm_v2_coin_wallet_isolation.candidate.sql" >/dev/null
q < "$repo/docs/sql/candidates/0007_farm_v2_transfer_atomicity.candidate.sql" >/dev/null
q < "$repo/docs/sql/candidates/0008_farm_v2_coin_receipts.candidate.sql" >/dev/null
q < "$repo/docs/sql/candidates/0009_farm_v2_remaining_coin_wiring.candidate.sql" >/dev/null

U=88000000-0000-4000-8000-000000000001
q -c "INSERT INTO auth.users VALUES('$U'); INSERT INTO public.core_wallets(owner_id,coin_balance) VALUES('$U',1000);" >/dev/null

# Race 1: two connections post the same transfer request at the same time.
"$bin/psql" -X -h 127.0.0.1 -p $port -U postgres -d postgres -qAt -c \
  "select farm_v2_bank.transfer('$U','race','in',10)->>'settled'" >/tmp/raceA.out 2>&1 &
A=$!
"$bin/psql" -X -h 127.0.0.1 -p $port -U postgres -d postgres -qAt -c \
  "select farm_v2_bank.transfer('$U','race','in',10)->>'settled'" >/tmp/raceB.out 2>&1 &
B=$!
wait $A || true; wait $B || true
cat /tmp/raceA.out /tmp/raceB.out
rows=$(q -c "select count(*) from farm_v2_bank.ledger where user_id='$U' and request_key='transfer:race'")
farm=$(q -c "select balance from farm_v2_bank.wallets where user_id='$U'")
central=$(q -c "select coin_balance from public.core_wallets where owner_id='$U'")
echo "race1 rows=$rows farm=$farm central=$central"
[ "$rows" = "1" ] || { echo "CONCURRENCY_FAIL: ledger rows $rows"; exit 90; }
[ "$farm" = "10" ] || { echo "CONCURRENCY_FAIL: farm $farm"; exit 90; }
[ "$central" = "990" ] || { echo "CONCURRENCY_FAIL: central $central"; exit 90; }

# Race 2: a historical transfer (central debited, no intent) settled by two connections.
q -c "select public.core_wallet_apply_transaction('$U',5,'coin','debit','farm-v2-transfer:legacy','farm_manual_transfer_in','legacy','farm_manual_transfer',NULL);" >/dev/null
"$bin/psql" -X -h 127.0.0.1 -p $port -U postgres -d postgres -qAt -c \
  "select farm_v2_bank.settle_transfer('$U','legacy')->>'status'" >/tmp/setA.out 2>&1 &
A=$!
"$bin/psql" -X -h 127.0.0.1 -p $port -U postgres -d postgres -qAt -c \
  "select farm_v2_bank.settle_transfer('$U','legacy')->>'status'" >/tmp/setB.out 2>&1 &
B=$!
wait $A || true; wait $B || true
cat /tmp/setA.out /tmp/setB.out
rows2=$(q -c "select count(*) from farm_v2_bank.ledger where user_id='$U' and request_key='transfer:legacy'")
farm2=$(q -c "select balance from farm_v2_bank.wallets where user_id='$U'")
central2=$(q -c "select coin_balance from public.core_wallets WHERE owner_id='$U'")
echo "race2 rows=$rows2 farm=$farm2 central=$central2"
[ "$rows2" = "1" ] || { echo "CONCURRENCY_FAIL: legacy rows $rows2"; exit 90; }
[ "$farm2" = "15" ] || { echo "CONCURRENCY_FAIL: legacy farm $farm2"; exit 90; }
[ "$central2" = "985" ] || { echo "CONCURRENCY_FAIL: legacy central $central2"; exit 90; }
echo "FARM_COIN_CONCURRENCY_OK"
