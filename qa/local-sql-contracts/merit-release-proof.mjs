import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";
const migrations = new URL("../../lib/db/migrations/", import.meta.url);
const get = name => readFileSync(new URL(name,migrations),"utf8");
const {PGlite} = await import(process.env.LOCAL_PGLITE_MODULE ? pathToFileURL(process.env.LOCAL_PGLITE_MODULE).href : "@electric-sql/pglite");
const owner = "11111111-1111-4111-8111-111111111111";
const request = "22222222-2222-4222-8222-222222222222";
const at = "2026-12-31T20:00:00Z";
const donate = "select public.farm_v2_merit_donate($1,$2,$3,$4) value";
const db = await PGlite.create();
const one = async (q,p=[]) => (await db.query(q,p)).rows[0];
try {
  await db.exec("create role anon nologin; create role authenticated nologin; create role farm_v2_runtime nologin; create schema auth; create table auth.users(id uuid primary key); create table public.core_wallet_ledger(id uuid primary key); create table public.core_wallets(owner_id uuid primary key,coin_balance int)");
  const bank = get("0004_farm_v2_local_coin_bank.sql");
  await db.exec(bank.slice(0,bank.indexOf("CREATE FUNCTION farm_v2_bank.transfer")).replace("'farm_crop_exchange','farm_mission_reward'","'farm_crop_exchange','farm_mission_reward','farm_pot_synthesis'"));
  await db.exec("revoke all on all functions in schema farm_v2_bank from public,anon,authenticated; grant usage on schema farm_v2_bank to farm_v2_runtime; grant execute on function farm_v2_bank.read_balances(uuid),farm_v2_bank.post_coin(uuid,text,integer,text,text,text) to farm_v2_runtime");
  await db.exec(get("0017_farm_v2_merit.sql"));
  await db.exec(get("0022_farm_v2_merit_wallet_debit.sql"));
  await db.query("insert into auth.users(id) values($1)",[owner]);
  await db.query("insert into farm_v2_bank.wallets(user_id,balance) values($1,100)",[owner]);
  await db.exec("create function public.qa_fail_late_merit() returns trigger language plpgsql as $$ begin if new.coins=17 then raise exception 'QA_INJECTED_LATE_FAILURE'; end if; return new; end $$; create trigger qa_fail_late_merit before insert on public.farm_v2_merit_donations for each row execute function public.qa_fail_late_merit(); set time zone 'Asia/Taipei'; set role farm_v2_runtime;");
  const args=[owner,request,40,at]; const receipt=(await one(donate,args)).value;
  assert.equal(receipt.coinBalance,60); assert.equal(receipt.meritTotal,40); assert.equal(receipt.month,"2026-12-01");
  assert.deepEqual((await one(donate,[...args.slice(0,3),"2026-12-31T20:01:00Z"])).value,receipt);
  await assert.rejects(one(donate,[owner,request,41,at]),/MERIT_REQUEST_CONFLICT/);
  await assert.rejects(one(donate,[owner,"33333333-3333-4333-8333-333333333333",101,at]),/MERIT_WALLET_INSUFFICIENT/);
  await assert.rejects(one(donate,[owner,"44444444-4444-4444-8444-444444444444",17,at]),/QA_INJECTED_LATE_FAILURE/);
  await assert.rejects(one("select farm_v2_bank.post_coin($1,'merit:orphan',1,'debit','farm_merit_donation','merit:orphan')",[owner]),/MERIT_BANK_DEBIT_REQUIRES_RECEIPT/);
  await db.exec("reset role");
  assert.deepEqual(await one("select (select balance from farm_v2_bank.wallets) as coins, (select count(*)::int from farm_v2_bank.ledger) as debits, (select sum(merit)::int from public.farm_v2_merit_donations) as merit"),{coins:60,debits:1,merit:40});
  for (const role of ["anon","authenticated"]) {
    assert.equal((await one("select has_function_privilege($1,'public.farm_v2_merit_donate(uuid,uuid,integer,timestamptz)','execute') yes",[role])).yes,false);
  }
  assert.deepEqual(await one("select has_function_privilege('farm_v2_runtime','public.farm_v2_merit_record_mountain(uuid,integer,timestamptz)','execute') plant, has_table_privilege('farm_v2_runtime','public.farm_v2_merit_donations','INSERT') direct"),{plant:false,direct:false});
  console.log(JSON.stringify({isolated_postgresql: (await one("show server_version")).server_version,coins:60,merit:40,debits:1,dedupe:true,late_rollback:true,orphan_debit_denied:true,permission_isolation:true}));
} finally { await db.close(); }
