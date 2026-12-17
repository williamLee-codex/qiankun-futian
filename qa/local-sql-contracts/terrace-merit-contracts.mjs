import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";

const root = process.env.FARM_MIGRATIONS
  ? process.env.FARM_MIGRATIONS.replace(/\/?$/, "/")
  : new URL("../../lib/db/migrations/", import.meta.url).pathname;
const db = await PGlite.create();
await db.exec(`
  create role farm_v2_runtime nologin;
  create schema if not exists farm_v2_bank;
  create table farm_v2_bank.wallet_balances (user_id uuid, currency text, balance bigint);
`);
for (const f of ["0015_farm_v2_terrace_fruit_shop.sql","0016_farm_v2_terrace_treasure_display.sql","0017_farm_v2_merit.sql","0020_farm_v2_task_events.sql","0021_farm_v2_terrace_treasure_ownership_on_order.sql"])
  await db.exec(readFileSync(root + f, "utf8"));

const U = "11111111-1111-4111-8111-111111111111";
const req = n => `22222222-2222-4222-8222-${String(n).padStart(12, "0")}`;
let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { cond ? (pass++, console.log("PASS", name)) : (fail++, console.log("FAIL", name, extra)); };
async function throws(name, sql, params, code) {
  try { await db.query(sql, params); ok(name, false, "no error raised"); }
  catch (e) { ok(name, String(e.message).includes(code), `got: ${e.message}`); }
}

// ---- 仙果寶閣 ----
await db.exec(`insert into farm_v2_terrace_fruit_grants (user_id,zhu,bodhi,creation,source,cleared_at)
  values ('${U}',1000,1000,1000,'qa-acceptance',now())`);
const view = (await db.query("select farm_v2_terrace_fruit_shop_view($1) v", [U])).rows[0].v;
ok("catalog loads 24 rows", view.catalog.length === 24, `got ${view.catalog.length}`);
ok("balance reflects grant", view.balance.zhuguo === 1000);

const o1 = (await db.query("select farm_v2_terrace_fruit_shop_order($1,$2,$3,$4) r", [U, req(2), "spirit-beast-food", 3])).rows[0].r;
ok("order commits", o1.status === "ordered" && o1.cost.zhu === 15 && o1.balance.zhuguo === 985);
const replay = (await db.query("select farm_v2_terrace_fruit_shop_order($1,$2,$3,$4) r", [U, req(2), "spirit-beast-food", 3])).rows[0].r;
ok("resend returns identical receipt", JSON.stringify(replay) === JSON.stringify(o1));
ok("resend writes one order row", (await db.query("select count(*)::int c from farm_v2_terrace_fruit_orders where user_id=$1", [U])).rows[0].c === 1);
await throws("resend with different qty is rejected", "select farm_v2_terrace_fruit_shop_order($1,$2,$3,$4)", [U, req(2), "spirit-beast-food", 4], "FARM_FRUIT_REQUEST_CONFLICT");
await throws("weekly cap enforced", "select farm_v2_terrace_fruit_shop_order($1,$2,$3,$4)", [U, req(3), "spirit-beast-food", 12], "FARM_FRUIT_STOCK_EXHAUSTED");
await throws("quantity bounds enforced", "select farm_v2_terrace_fruit_shop_order($1,$2,$3,$4)", [U, req(4), "spirit-beast-food", 0], "FARM_FRUIT_QUANTITY");
await throws("unknown sku rejected", "select farm_v2_terrace_fruit_shop_order($1,$2,$3,$4)", [U, req(5), "nope", 1], "FARM_FRUIT_SKU_UNKNOWN");

// 仙緣珍藏 piece purchase grants ownership exactly once
const piece = (await db.query("select farm_v2_terrace_fruit_shop_order($1,$2,$3,$4) r", [U, req(6), "amethyst-tree", 1])).rows[0].r;
ok("piece order commits", piece.status === "ordered");
ok("piece order grants ownership", (await db.query("select count(*)::int c from farm_v2_terrace_treasure_ownership where user_id=$1 and piece='01'", [U])).rows[0].c === 1);
await throws("second copy of same piece rejected", "select farm_v2_terrace_fruit_shop_order($1,$2,$3,$4)", [U, req(7), "amethyst-tree", 1], "FARM_FRUIT_PIECE_OWNED");

// ---- 仙緣珍藏陳設 ----
const snap0 = (await db.query("select farm_v2_terrace_treasure_snapshot($1) s", [U])).rows[0].s;
ok("snapshot lists three slots", snap0.slots.length === 3 && snap0.slots[0] === null);
ok("snapshot lists owned piece", snap0.owned.includes("01"));
const e1 = (await db.query("select farm_v2_terrace_treasure_display_edit($1,$2,$3,$4) s", [U, req(8), 1, "01"])).rows[0].s;
ok("display edit places owned piece", e1.slots[0] === "01");
await throws("unowned piece rejected", "select farm_v2_terrace_treasure_display_edit($1,$2,$3,$4)", [U, req(9), 2, "05"], "FARM_TREASURE_NOT_OWNED");
await throws("slot bounds enforced", "select farm_v2_terrace_treasure_display_edit($1,$2,$3,$4)", [U, req(10), 4, "01"], "FARM_TREASURE_SLOT_INVALID");
const e2 = (await db.query("select farm_v2_terrace_treasure_display_edit($1,$2,$3,$4) s", [U, req(11), 1, null])).rows[0].s;
ok("slot can be cleared", e2.slots[0] === null);

// ---- 功德殿 ----
await db.exec(`insert into farm_v2_bank.wallet_balances values ('${U}','coin',5000)`);
ok("merit wallet reads bank", (await db.query("select farm_v2_merit_wallet($1) w", [U])).rows[0].w === 5000);
const d1 = (await db.query("select farm_v2_merit_record_donation($1,$2,$3,$4,$5,$6,now()) r", [U, req(12), 100, 10, "2026-12-01", 0])).rows[0].r;
const d2 = (await db.query("select farm_v2_merit_record_donation($1,$2,$3,$4,$5,$6,now()) r", [U, req(12), 100, 10, "2026-12-01", 0])).rows[0].r;
ok("donation replay returns same receipt", JSON.stringify(d1) === JSON.stringify(d2));
ok("donation replay writes one row", (await db.query("select count(*)::int c from farm_v2_merit_donations where user_id=$1", [U])).rows[0].c === 1);
ok("merit ledger does NOT debit the wallet", (await db.query("select farm_v2_merit_wallet($1) w", [U])).rows[0].w === 5000);
const m1 = (await db.query("select farm_v2_merit_record_mountain($1,$2,now()) r", [U, 3])).rows[0].r;
const m2 = (await db.query("select farm_v2_merit_record_mountain($1,$2,now()) r", [U, 3])).rows[0].r;
ok("mountain plant is idempotent", (await db.query("select count(*)::int c from farm_v2_merit_mountains where user_id=$1", [U])).rows[0].c === 1 && m1.status === "committed" && m2.status === "committed");
await throws("mountain species bounds enforced", "select farm_v2_merit_record_mountain($1,$2,now())", [U, 7], "MERIT_SPECIES_INVALID");

// ---- 任務事件 ----
const t1 = (await db.query("select farm_v2_task_event_record($1,$2,$3,$4,now()) r", [U, req(13), "sow", 2])).rows[0].r;
const t2 = (await db.query("select farm_v2_task_event_record($1,$2,$3,$4,now()) r", [U, req(13), "sow", 2])).rows[0].r;
ok("task event records once", t1 === "recorded" && t2 === "duplicate");
await throws("task event action whitelist", "select farm_v2_task_event_record($1,$2,$3,$4,now())", [U, req(14), "explode", 0], "TASK_EVENT_INPUT");
const counts = (await db.query("select farm_v2_task_event_counts($1, now()-interval '1 day', now()+interval '1 day') c", [U])).rows[0].c;
ok("task event counts project", JSON.stringify(counts).includes('"sow"'), JSON.stringify(counts));

// ---- RLS: browser roles must have no access ----
await db.exec("create role authenticated nologin");
await db.exec("set role authenticated");
await throws("authenticated cannot read merit ledger", "select count(*) from farm_v2_merit_donations", [], "permission denied");
await db.exec("reset role");

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
