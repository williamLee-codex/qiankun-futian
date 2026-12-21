#!/usr/bin/env bash
# Isolated proof: local PostgreSQL 17 cluster on loopback, no shared database.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"; repo="$(cd "$here/../.." && pwd)"
bin=/usr/lib/postgresql/17/bin; data=/tmp/pgdata-coin-$$; port=55433
cleanup(){ "$bin/pg_ctl" -D "$data" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$data"; }
trap cleanup EXIT
"$bin/initdb" -D "$data" -U postgres -A trust >/dev/null
"$bin/pg_ctl" -D "$data" -o "-p $port -k /tmp -c listen_addresses=127.0.0.1" -l /tmp/pgcoin.log start >/dev/null
for _ in $(seq 1 40); do "$bin/pg_isready" -h 127.0.0.1 -p $port -U postgres >/dev/null 2>&1 && break; sleep 0.5; done
q(){ "$bin/psql" -X -h 127.0.0.1 -p $port -U postgres -d postgres -v ON_ERROR_STOP=1 -qAt "$@"; }
q < "$here/fixture.sql" >/dev/null
# Only the wallet primitives 0007 needs; the rest of 0004 depends on production schemas.
 sed -n "1,86p" "$repo/lib/db/migrations/0004_farm_v2_local_coin_bank.sql" | q >/dev/null
q < "$repo/docs/sql/candidates/0006_farm_v2_coin_wallet_isolation.candidate.sql" >/dev/null
q < "$repo/docs/sql/candidates/0007_farm_v2_transfer_atomicity.candidate.sql" >/dev/null
q < "$repo/docs/sql/candidates/0008_farm_v2_coin_receipts.candidate.sql" >/dev/null
q < "$repo/docs/sql/candidates/0009_farm_v2_remaining_coin_wiring.candidate.sql" >/dev/null
q < "$repo/docs/sql/candidates/0010_farm_v2_coin_debit_and_refund.candidate.sql" >/dev/null
q < "$here/proof.sql" | tee /tmp/iso.log | grep -q FARM_COIN_ISOLATION_OK || { cat /tmp/iso.log; exit 90; }
q < "$here/proof2.sql" | tee /tmp/iso2.log | grep -q FARM_COIN_RECEIPTS_OK || { cat /tmp/iso2.log; exit 91; }
q < "$here/proof3.sql" | tee /tmp/iso3.log | grep -q FARM_COIN_DEBIT_REFUND_OK || { cat /tmp/iso3.log; exit 92; }
echo "FARM_COIN_ISOLATION_ALL_OK"
