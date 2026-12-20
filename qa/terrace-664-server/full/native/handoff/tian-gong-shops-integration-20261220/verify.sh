#!/usr/bin/env bash
# Disposable PostgreSQL 17 check for the two approved shops (仙果寶閣 /
# 仙緣珍藏). Values are compared, never rewritten; nothing leaves loopback.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
base="$here/../release-preflight/source/artifacts/api-server/docs/sql/terrace"
repo="$(cd "$here/../../../../../.." && pwd)"
catalog="$repo/artifacts/qiankun-farm/src/game/v2/terraceFruitCatalog.ts"
name="terrace-shops-proof-$$"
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

q -c 'CREATE ROLE anon; CREATE ROLE authenticated;'
fm < "$base/terrace-progression.sql" >/dev/null
fm < "$base/terrace-treasure-display.sql" >/dev/null
echo "== guard: the shop install refuses a non-isolated database"
if f < "$base/terrace-fruit-shop.sql" >/tmp/shop-guard.log 2>&1; then echo "FAIL guard"; exit 90; fi
grep -q TERRACE_SHOP_SYNTHETIC_ONLY /tmp/shop-guard.log || { echo "FAIL guard marker"; exit 90; }
fm < "$base/terrace-fruit-shop.sql" >/dev/null

echo "== 仙果寶閣 / 仙緣珍藏 transactions"
fm < "$here/shops-proof.sql" | tee /tmp/shops-proof.log | grep -q TERRACE_SHOPS_PROOF_OK \
  || { cat /tmp/shops-proof.log; exit 91; }

echo "== approved catalogue parity with the client table"
q -c "SELECT ordinal||'|'||sku||'|'||grade||'|'||label||'|'||zhu||'|'||bodhi||'|'||creation||'|'||stock_period||'|'||stock_cap||'|'||coalesce(piece,'')
        FROM farm_v2_terrace.fruit_shop_catalog ORDER BY ordinal" > /tmp/shop-catalog.txt
python3 - "$catalog" /tmp/shop-catalog.txt <<'PY'
import re,sys
ts, dump = sys.argv[1], sys.argv[2]
src = open(ts, encoding='utf-8').read()
rows = []
for m in re.finditer(r'\{ordinal:(\d+),sku:"([^"]+)",grade:"([^"]+)",label:"([^"]+)",zhu:(\d+),bodhi:(\d+),'
                     r'creation:(\d+),stockPeriod:"([^"]+)",stockCap:(\d+),piece:(null|"(\d+)")', src):
    o,sku,grade,label,zhu,bodhi,creation,period,cap,piece,digits = m.groups()
    rows.append('|'.join([o,sku,grade,label,zhu,bodhi,creation,period,cap,digits or '']))
db = [line for line in open(dump, encoding='utf-8').read().splitlines() if line.strip()]
if len(rows) != 24 or rows != db:
    diff = [(a,b) for a,b in zip(rows,db) if a!=b][:3]
    print("FAIL catalogue parity", len(rows), len(db), diff); sys.exit(1)
print(f"24 rows identical")
PY

echo "TERRACE_SHOPS_VERIFY_OK"
