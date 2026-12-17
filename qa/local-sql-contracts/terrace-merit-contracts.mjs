import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";

const root = process.env.FARM_MIGRATIONS
  ? process.env.FARM_MIGRATIONS.replace(/\/?$/, "/")
  : new URL("../../lib/db/migrations/", import.meta.url).pathname;
const db = await PGlite.create();

// The bank line owns this schema; this is the 0004 shape it publishes to us.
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

const files = [
  "0015_farm_v2_terrace_fruit_shop.sql", "0016_farm_v2_terrace_treasure_display.sql",
  "0017_farm_v2_merit.sql", "0020_farm_v2_task_events.sql",
  "0021_farm_v2_terrace_treasure_ownership_on_order.sql", "0022_farm_v2_merit_wallet_debit.sql",
];
for (const f of files) await db.exec(readFileSync(root + f, "utf8"));



const U = "11111111-1111-4111-8111-111111111111";
const req = n => `22222222-2222-4222-8222-${String(n).padStart(12, "0")}`;
let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { cond ? (pass++, console.log("PASS", name)) : (fail++, console.log("FAIL", name, extra)); };
async function throws(name, sql, params, code) {
  try { await db.query(sql, params); ok(name, false, "no error raised"); }
  catch (e) { ok(name, String(e.message).includes(code), `got: ${e.message}`); }
}
const one = async (sql, params) => (await db.query(sql, params)).rows[0];

// The bank line owns post_coin; 0022 may only add its own reason to it.
const postCoin = (file) => {
  const sql = readFileSync(root + file, "utf8");
  const start = sql.indexOf("CREATE OR REPLACE FUNCTION farm_v2_bank.post_coin");
  return sql.slice(start, sql.indexOf("END; $$;", start)).replace(/\s+/g, " ");
};
const bankBody = postCoin("0004_farm_v2_local_coin_bank.sql");
const meritBody = postCoin("0022_farm_v2_merit_wallet_debit.sql");
let drift = 0;
const driftCheck = (name, cond) => { cond ? drift++ : (fail++, console.log("FAIL", name)); };
driftCheck("the bank debit path only gained the merit reason",
  meritBody.replace(",'farm_merit_donation'", "") === bankBody.replace("'farm_crop_exchange','farm_mission_reward'","'farm_crop_exchange','farm_mission_reward','farm_pot_synthesis'"));
ok("bank debit path is unchanged apart from the merit reason", drift === 1);

// ---- 仙果寶閣 ----
await db.exec(`insert into farm_v2_terrace_fruit_grants (user_id,zhu,bodhi,creation,source,cleared_at)
  values ('${U}',1000,1000,1000,'qa-acceptance',now())`);
const view = (await one("select farm_v2_terrace_fruit_shop_view($1) v", [U])).v;
ok("catalog loads 24 rows", view.catalog.length === 24, `got ${view.catalog.length}`);
ok("balance reflects grant", view.balance.zhuguo === 1000);

const o1 = (await one("select farm_v2_terrace_fruit_shop_order($1,$2,$3,$4) r", [U, req(2), "spirit-beast-food", 3])).r;
ok("order commits", o1.status === "ordered" && o1.cost.zhu === 15 && o1.balance.zhuguo === 985);
const replay = (await one("select farm_v2_terrace_fruit_shop_order($1,$2,$3,$4) r", [U, req(2), "spirit-beast-food", 3])).r;
ok("resend returns identical receipt", JSON.stringify(replay) === JSON.stringify(o1));
ok("resend writes one order row", (await one("select count(*)::int c from farm_v2_terrace_fruit_orders where user_id=$1", [U])).c === 1);
await throws("resend with different qty is rejected", "select farm_v2_terrace_fruit_shop_order($1,$2,$3,$4)", [U, req(2), "spirit-beast-food", 4], "FARM_FRUIT_REQUEST_CONFLICT");
await throws("weekly cap enforced", "select farm_v2_terrace_fruit_shop_order($1,$2,$3,$4)", [U, req(3), "spirit-beast-food", 12], "FARM_FRUIT_STOCK_EXHAUSTED");
await throws("quantity bounds enforced", "select farm_v2_terrace_fruit_shop_order($1,$2,$3,$4)", [U, req(4), "spirit-beast-food", 0], "FARM_FRUIT_QUANTITY");
await throws("unknown sku rejected", "select farm_v2_terrace_fruit_shop_order($1,$2,$3,$4)", [U, req(5), "nope", 1], "FARM_FRUIT_SKU_UNKNOWN");

const piece = (await one("select farm_v2_terrace_fruit_shop_order($1,$2,$3,$4) r", [U, req(6), "amethyst-tree", 1])).r;
ok("piece order commits", piece.status === "ordered");
ok("piece order grants ownership", (await one("select count(*)::int c from farm_v2_terrace_treasure_ownership where user_id=$1 and piece='01'", [U])).c === 1);
await throws("second copy of same piece rejected", "select farm_v2_terrace_fruit_shop_order($1,$2,$3,$4)", [U, req(7), "amethyst-tree", 1], "FARM_FRUIT_PIECE_OWNED");

// ---- 仙緣珍藏陳設 ----
const snap0 = (await one("select farm_v2_terrace_treasure_snapshot($1) s", [U])).s;
ok("snapshot lists three slots", snap0.slots.length === 3 && snap0.slots[0] === null);
ok("snapshot lists owned piece", snap0.owned.includes("01"));
const e1 = (await one("select farm_v2_terrace_treasure_display_edit($1,$2,$3,$4) s", [U, req(8), 1, "01"])).s;
ok("display edit places owned piece", e1.slots[0] === "01");
await throws("unowned piece rejected", "select farm_v2_terrace_treasure_display_edit($1,$2,$3,$4)", [U, req(9), 2, "05"], "FARM_TREASURE_NOT_OWNED");
await throws("slot bounds enforced", "select farm_v2_terrace_treasure_display_edit($1,$2,$3,$4)", [U, req(10), 4, "01"], "FARM_TREASURE_SLOT_INVALID");
const e2 = (await one("select farm_v2_terrace_treasure_display_edit($1,$2,$3,$4) s", [U, req(11), 1, null])).s;
ok("slot can be cleared", e2.slots[0] === null);

// ---- 功德殿：錢包扣款與功德入帳 ----
await db.exec(`insert into farm_v2_bank.wallets(user_id,balance) values ('${U}',5000)`);
ok("merit wallet reads the bank interface", (await one("select farm_v2_merit_wallet($1) w", [U])).w === 5000);

const at = "2026-12-17T09:00:00Z";
const d1 = (await one("select farm_v2_merit_donate($1,$2,$3,$4) r", [U, req(20), 1000, at])).r;
ok("donation commits with a debit", d1.status === "committed" && d1.coins === 1000 && d1.coinBalance === 4000 && d1.meritTotal === 1000, JSON.stringify(d1));
ok("wallet debited by the donation", (await one("select balance from farm_v2_bank.wallets where user_id=$1", [U])).balance === 4000);
ok("merit entry written", (await one("select count(*)::int c from farm_v2_merit_donations where user_id=$1", [U])).c === 1);
const ledger = await one("select amount,direction,reason,reference from farm_v2_bank.ledger where user_id=$1", [U]);
ok("one bank ledger row with the merit reason", ledger.amount === 1000 && ledger.direction === "debit" && ledger.reason === "farm_merit_donation" && ledger.reference === `merit:${req(20)}`, JSON.stringify(ledger));

const d1b = (await one("select farm_v2_merit_donate($1,$2,$3,$4) r", [U, req(20), 1000, at])).r;
ok("resend returns the same receipt", JSON.stringify(d1b) === JSON.stringify(d1));
ok("resend debits once", (await one("select balance from farm_v2_bank.wallets where user_id=$1", [U])).balance === 4000);
ok("resend writes one donation and one ledger row", (await one("select count(*)::int c from farm_v2_merit_donations where user_id=$1", [U])).c === 1
  && (await one("select count(*)::int c from farm_v2_bank.ledger where user_id=$1", [U])).c === 1);

await throws("resend with a different amount is rejected", "select farm_v2_merit_donate($1,$2,$3,$4)", [U, req(20), 500, at], "MERIT_REQUEST_CONFLICT");
await throws("insufficient coins are refused", "select farm_v2_merit_donate($1,$2,$3,$4)", [U, req(21), 4001, at], "MERIT_WALLET_INSUFFICIENT");
ok("refused donation leaves no merit entry", (await one("select count(*)::int c from farm_v2_merit_donations where request_id=$1", [req(21)])).c === 0);
ok("refused donation leaves the balance", (await one("select balance from farm_v2_bank.wallets where user_id=$1", [U])).balance === 4000);
ok("refused donation leaves no bank ledger row", (await one("select count(*)::int c from farm_v2_bank.ledger where user_id=$1", [U])).c === 1);

const broke = "33333333-3333-4333-8333-333333333333";
await throws("a wallet with no coins is refused", "select farm_v2_merit_donate($1,$2,$3,$4)", [broke, req(22), 100, at], "MERIT_WALLET_INSUFFICIENT");
ok("refused first donation leaves no wallet row", (await one("select count(*)::int c from farm_v2_bank.wallets where user_id=$1", [broke])).c === 0);

await throws("amount bounds enforced", "select farm_v2_merit_donate($1,$2,$3,$4)", [U, req(23), 0, at], "MERIT_AMOUNT_INVALID");
await throws("merit amount must be positive", "select farm_v2_merit_donate($1,$2,$3,$4)", [U, req(24), -5, at], "MERIT_AMOUNT_INVALID");

await db.exec(`insert into public.farm_v2_merit_donations (user_id,request_id,coins,merit,month,carry,receipt)
  values ('${U}','${req(25)}',10,10,'2026-12-01',0,'{"status":"committed"}')`);
await throws("a merit entry without its debit is refused", "select farm_v2_merit_donate($1,$2,$3,$4)", [U, req(25), 10, at], "MERIT_LEDGER_INCONSISTENT");
await db.exec(`delete from public.farm_v2_merit_donations where request_id='${req(25)}'`);

// The bank path itself keeps its own guards.
await throws("the merit reason cannot credit", "select farm_v2_bank.post_coin($1,$2,$3,'credit','farm_merit_donation','x')", [U, "merit:qa-credit", 10], "INVALID_FARM_WALLET_OPERATION");
await throws("unknown reasons stay refused", "select farm_v2_bank.post_coin($1,$2,$3,'debit','farm_gift','x')", [U, "merit:qa-gift", 10], "INVALID_FARM_WALLET_OPERATION");
await throws("a reused request cannot change intent", "select farm_v2_bank.post_coin($1,$2,$3,'debit','farm_merit_donation','merit:'||$4::text)", [U, `merit:${req(20)}`, 999, req(20)], "FARM_WALLET_INTENT_MISMATCH");
await throws("the bank ledger is immutable", "update farm_v2_bank.ledger set amount=1 where user_id=$1", [U], "FARM_COIN_LEDGER_IMMUTABLE");

// ---- 受限交易角色 ----
await db.exec("set role farm_v2_runtime");
const asRuntime = (await one("select farm_v2_merit_wallet($1) w", [U])).w;
ok("runtime role can read the merit wallet", asRuntime === 4000, `got ${asRuntime}`);
const d2 = (await one("select farm_v2_merit_donate($1,$2,$3,$4) r", [U, req(26), 500, at])).r;
ok("runtime role can donate", d2.status === "committed" && d2.coinBalance === 3500, JSON.stringify(d2));
const history = (await one("select farm_v2_merit_donations($1) h", [U])).h;
ok("runtime role can read the donation history", Array.isArray(history) && history.length === 2, `got ${JSON.stringify(history)}`);
await throws("runtime role cannot plant via donation migration", "select farm_v2_merit_record_mountain($1,$2,$3)", [U, 3, at], "permission denied");
const mountains = (await one("select farm_v2_merit_mountains($1) m", [U])).m;
ok("runtime role can read the unchanged mountain state", Array.isArray(mountains) && mountains.length === 0);
await throws("runtime role cannot use the ledger-only writer", "select farm_v2_merit_record_donation($1,$2,$3,$4,$5,$6,$7)", [U, req(27), 10, 10, "2026-12-01", 0, at], "permission denied");
await throws("runtime role cannot touch the bank ledger", "select count(*) from farm_v2_bank.ledger", [], "permission denied");
await db.exec("reset role");
await db.exec("set role authenticated");
await throws("authenticated cannot donate", "select farm_v2_merit_donate($1,$2,$3,$4)", [U, req(28), 10, at], "permission denied");
await throws("authenticated cannot read the merit ledger", "select count(*) from farm_v2_merit_donations", [], "permission denied");
await db.exec("reset role");

// ---- 任務事件 ----
const t1 = (await one("select farm_v2_task_event_record($1,$2,$3,$4,now()) r", [U, req(13), "sow", 2])).r;
const t2 = (await one("select farm_v2_task_event_record($1,$2,$3,$4,now()) r", [U, req(13), "sow", 2])).r;
ok("task event records once", t1 === "recorded" && t2 === "duplicate");
await throws("task event action whitelist", "select farm_v2_task_event_record($1,$2,$3,$4,now())", [U, req(14), "explode", 0], "TASK_EVENT_INPUT");
const counts = (await one("select farm_v2_task_event_counts($1, now()-interval '1 day', now()+interval '1 day') c", [U])).c;
ok("task event counts project", JSON.stringify(counts).includes('"sow"'), JSON.stringify(counts));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
