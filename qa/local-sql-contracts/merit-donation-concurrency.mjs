// Two real client sessions against one PostgreSQL engine, to prove the
// donation lock, the balance guard and the replay key hold under contention.
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import pg from "pg";
import { readFileSync } from "node:fs";

const root = process.env.FARM_MIGRATIONS
  ? process.env.FARM_MIGRATIONS.replace(/\/?$/, "/")
  : new URL("../../lib/db/migrations/", import.meta.url).pathname;

const db = await PGlite.create();
await db.exec(`
  create role anon nologin;
  create role authenticated nologin;
  create role farm_v2_runtime nologin;
  create schema farm_v2_bank;
  create table farm_v2_bank.wallets (user_id uuid primary key, balance integer not null default 0 check (balance >= 0), updated_at timestamptz not null default now());
  create table farm_v2_bank.ledger (id uuid primary key default gen_random_uuid(), user_id uuid not null references farm_v2_bank.wallets(user_id),
    request_key text not null, amount integer not null check (amount > 0), direction text not null check (direction in ('credit','debit')),
    reason text not null, reference text not null, central_transaction_id uuid, created_at timestamptz not null default now(), unique (user_id, request_key));
  alter table farm_v2_bank.wallets enable row level security;
  alter table farm_v2_bank.ledger enable row level security;
  create table public.core_wallets (owner_id uuid primary key, coin_balance integer not null default 0);
  create function farm_v2_bank.read_balances(p_user uuid) returns jsonb language sql security definer set search_path='' as $$
    select jsonb_build_object('coins',coalesce((select balance from farm_v2_bank.wallets where user_id=p_user),0),
    'centralCoins',coalesce((select coin_balance from public.core_wallets where owner_id=p_user),0),'localCoinsEnabled',true);
  $$;
  create function farm_v2_bank.immutable_ledger() returns trigger language plpgsql set search_path='' as $$
    begin raise exception 'FARM_COIN_LEDGER_IMMUTABLE'; end; $$;
  create trigger immutable_ledger before update or delete on farm_v2_bank.ledger for each row execute function farm_v2_bank.immutable_ledger();
  grant usage on schema farm_v2_bank to farm_v2_runtime;
  grant execute on function farm_v2_bank.read_balances(uuid) to farm_v2_runtime;
`);
const bank = readFileSync(root + '0004_farm_v2_local_coin_bank.sql','utf8');
await db.exec(bank.slice(bank.indexOf('CREATE OR REPLACE FUNCTION farm_v2_bank.post_coin'),bank.indexOf('CREATE FUNCTION farm_v2_bank.transfer')).replace("'farm_crop_exchange','farm_mission_reward'","'farm_crop_exchange','farm_mission_reward','farm_pot_synthesis'"));

for (const f of ["0017_farm_v2_merit.sql", "0022_farm_v2_merit_wallet_debit.sql"])
  await db.exec(readFileSync(root + f, "utf8"));

const server = new PGLiteSocketServer({ db, port: 55432, host: "127.0.0.1", maxConnections: 4 });
await server.start();
const connect = () => new pg.Client({ host: "127.0.0.1", port: 55432, user: "postgres", database: "postgres" });

const U = "44444444-4444-4444-8444-444444444444";
const req = n => `55555555-5555-4555-8555-${String(n).padStart(12, "0")}`;
const at = "2026-12-17T09:00:00Z";
let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { cond ? (pass++, console.log("PASS", name)) : (fail++, console.log("FAIL", name, extra)); };
const donate = (client, request, coins) =>
  client.query("select farm_v2_merit_donate($1,$2,$3,$4) r", [U, request, coins, at]).then(r => r.rows[0].r);

await db.exec(`insert into farm_v2_bank.wallets(user_id,balance) values ('${U}',5000)`);

// Two different donations that each fit alone but not together.
const a = await connect(); await a.connect();
const b = await connect(); await b.connect();
const results = await Promise.allSettled([donate(a, req(1), 3000), donate(b, req(2), 3000)]);
const fulfilled = results.filter(r => r.status === "fulfilled");
const rejected = results.filter(r => r.status === "rejected");
ok("exactly one of two competing donations commits", fulfilled.length === 1 && rejected.length === 1,
  JSON.stringify(results.map(r => r.status === "fulfilled" ? "ok" : r.reason.message)));
ok("the loser is refused for insufficient coins", String(rejected[0]?.reason?.message).includes("MERIT_WALLET_INSUFFICIENT"), String(rejected[0]?.reason?.message));
const wallet = (await db.query("select balance from farm_v2_bank.wallets where user_id=$1", [U])).rows[0].balance;
ok("balance moved exactly once", wallet === 2000, `got ${wallet}`);
ok("one merit entry and one ledger row", (await db.query("select count(*)::int c from farm_v2_merit_donations where user_id=$1", [U])).rows[0].c === 1
  && (await db.query("select count(*)::int c from farm_v2_bank.ledger where user_id=$1", [U])).rows[0].c === 1);

// The same request id from two sessions at once.
const same = await Promise.allSettled([donate(a, req(3), 500), donate(b, req(3), 500)]);
ok("both duplicate sends succeed", same.every(r => r.status === "fulfilled"), JSON.stringify(same.map(r => r.status)));
ok("both return the same receipt", same[0].value && JSON.stringify(same[0].value) === JSON.stringify(same[1].value),
  `${JSON.stringify(same[0].value)} vs ${JSON.stringify(same[1].value)}`);
const wallet2 = (await db.query("select balance from farm_v2_bank.wallets where user_id=$1", [U])).rows[0].balance;
ok("the duplicate pair debits once", wallet2 === 1500, `got ${wallet2}`);
ok("one merit entry for the duplicate pair", (await db.query("select count(*)::int c from farm_v2_merit_donations where user_id=$1", [U])).rows[0].c === 2);

// A conflicting duplicate is refused even while the row exists.
const conflict = await Promise.allSettled([donate(a, req(3), 900)]);
ok("a conflicting duplicate is refused", conflict[0].status === "rejected" && String(conflict[0].reason.message).includes("MERIT_REQUEST_CONFLICT"),
  String(conflict[0].reason?.message));

await a.end(); await b.end();
await server.stop();
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
