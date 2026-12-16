import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import pg from "../../../lib/db/node_modules/pg/lib/index.js";
import {drizzle} from "drizzle-orm/node-postgres";
import {harvestFarmV2Land} from "../src/lib/farm-v2-harvest";
import * as schema from "../../../lib/db/src/schema/farm-v2";
import {createEmptyFarmWarehouse} from "../../qiankun-farm/src/game/v2/warehouseRuntime";
import {createMissionState} from "../../qiankun-farm/src/game/v2/missionRuntime";
const host="ep-dry-water-bimkql5d.c-5.ap-southeast-1.aws.neon.tech";
let step="guard";
async function run() {
 const e=process.env;
 assert.equal(e.VERCEL_ENV,"preview");
 assert.equal(e.VERCEL_GIT_COMMIT_REF,"xiaowei/farm-v2-neon-rollback-proof-20261216");
 if(e.VERCEL_PROJECT_ID) assert.equal(e.VERCEL_PROJECT_ID,"prj_yHLoOaazys2QKouxgRwWox4czYRy");
 assert.equal(e.FARM_V2_ENTRY_ENABLED,"0");
 assert.equal(e.FARM_V2_ATOMIC_POT_ENABLED,"0");
 assert.equal(e.FARM_DB_CONNECTION_MODE,"direct");
 assert.equal(e.FARM_V2_PREVIEW_DB_HOST,host);
 const u=new URL(e.DATABASE_URL);
 assert(["postgres:","postgresql:"].includes(u.protocol)&&u.hostname===host&&u.pathname==="/neondb"&&u.username==="farm_v2_runtime"&&u.password&&!u.hash&&(!u.port||u.port==="5432"));
 assert([...u.searchParams.keys()].every(k=>["sslmode","channel_binding"].includes(k)));
 assert.equal(u.searchParams.getAll("sslmode").length,1);
 assert(["require","verify-full"].includes(u.searchParams.get("sslmode")));
 const bound=u.searchParams.getAll("channel_binding");
 assert(bound.length===0||(bound.length===1&&bound[0]==="require"));
 u.search="";
 const client=new pg.Client({connectionString:u.href,ssl:{rejectUnauthorized:true},enableChannelBinding:bound.length===1,
   connectionTimeoutMillis:6500,query_timeout:10000,application_name:"farm_v2_owned_rollback_preview",
   options:"-c lock_timeout=2000 -c statement_timeout=6000 -c idle_in_transaction_session_timeout=10000"});
 const origFetch=globalThis.fetch;
 try {
  step="connection";
  await client.connect();
  assert(client.connection.stream.encrypted===true&&client.connection.stream.authorized===true);
  const {rows:[meta]}=await client.query(`SELECT current_database()='neondb' AS db,
    EXISTS(SELECT 1 FROM pg_roles WHERE rolname=current_user AND rolname='farm_v2_runtime' AND
    NOT(rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication)) AS restricted,
    NOT EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE (n.nspname,c.relname) IN (('public','core_wallets'),('public','core_wallet_ledger'),('core','wallets'),('core','wallet_ledger'),('farm_v2_bank','ledger'))
    AND has_table_privilege(current_user,c.oid,'INSERT,UPDATE,DELETE,TRUNCATE')) AS no_wallet`);
  assert(meta?.db===true&&meta.restricted===true&&meta.no_wallet===true);
  globalThis.fetch=async()=>{throw new Error("QA_UNEXPECTED_NETWORK");};
  for(const flag of ["FARM_V2_LOCAL_COINS_ENABLED","FARM_V2_TALISMAN_ENABLED","FARM_V2_FARMER_SPIRIT_HISTORY","FARM_V2_RANK_EARNINGS_CAPTURE"]) delete e[flag];
  e.FARM_V2_MANUAL_HARVEST_0051="1";
  const actor=randomUUID(), requestId="qa-"+randomUUID(), current=new Date();
  const at=new Date(+current-5*3600000);
  const rolledBack=new Error("expected disposable rollback");
  const simulated=new Error("expected savepoint rollback");
  const db=drizzle(client,{schema});
  const ids=[1,2,3,4,5,6];
  const receiptId=landId=>requestId+"-"+landId;
  const invoke=(landId,id=receiptId(landId))=>harvestFarmV2Land({userId:actor,requestId:id,landId,now:current});
  const read=async(landId)=> {
    const result=await client.query(`select l.lifecycle,l.version::int as version,
     coalesce((p.warehouse_state->'crops'->>$3::text)::int,0) as stock,
     (select count(*)::int from public.farm_v2_mutation where user_id=$1 and request_id=$2
       and action='HARVEST:'||$3::text and transaction_state='COMPLETED') as completed
     from public.farm_v2_player_state p join public.farm_v2_land l using(user_id)
     where p.user_id=$1 and l.land_id=$3::text::integer`,[actor,receiptId(landId),String(landId)]);
    assert.equal(result.rowCount,1);return result.rows[0];
  };
  step="fixture";
  try {
   await db.transaction(async outer=>{
    // Production service binds to native PostgreSQL savepoints; outer scope always rolls back.
    globalThis.neonQA=outer;
    await client.query(`insert into public.farm_v2_player_state
        (user_id,first_farm_entered_at,access_state,warehouse_state,mission_state,pet_state,farmer_state)
        values($1,$2,'{}',$3,$4,'{}','{}')`,
        [actor,new Date(+current-1000),createEmptyFarmWarehouse(),createMissionState(+current)]);
    await client.query(`insert into public.farm_v2_land
        (user_id,land_id,access_active,lifecycle,planted_quantity,planted_at,matures_at,version)
        select $1, id, true, 'MATURE', case when id=6 then 2 else 3 end, $2, $3, 7 from generate_series(1,6) id`,[actor,at,new Date(+current-1000)]);
    step="savepoint";
    await assert.rejects(outer.transaction(async nested=>{
      globalThis.neonQA=nested;
      const first=await invoke(1);
      assert.equal(first.creditedQuantity,18);
      throw simulated;
    }),e=>e===simulated);
    globalThis.neonQA=outer;
    assert.deepEqual(await read(1),{lifecycle:"MATURE",version:7,stock:0,completed:0});
    for (const landId of ids) {
     step="harvest_field_"+landId;
     const first=await invoke(landId), second=await invoke(landId);
     const expected=landId===6?12:18;
     assert.equal(first.creditedQuantity,expected);
     assert.deepEqual(JSON.parse(JSON.stringify(second)),JSON.parse(JSON.stringify(first)));
     const after=await read(landId);
     assert.notEqual(after.lifecycle,"MATURE");
     assert.equal(after.version,8);
     assert.equal(after.stock,expected);
     assert.equal(after.completed,1);
     if(landId===1) {
      await assert.rejects(invoke(2,receiptId(1)),/REQUEST_ID_ACTION_MISMATCH/);
      assert.deepEqual(await read(2),{lifecycle:"MATURE",version:7,stock:0,completed:0});
     }
    }
    throw rolledBack;
   });
   throw Error("unexpected commit");
  } catch(error) { if(error!==rolledBack) throw error; }
  step="no_residuals";
  const {rows:[counts]}=await client.query(`select
    (select count(*)::int from public.farm_v2_player_state where user_id=$1) as players,
    (select count(*)::int from public.farm_v2_land where user_id=$1) as lands,
    (select count(*)::int from public.farm_v2_mutation where user_id=$1) as mutations`,[actor]);
  assert.deepEqual(counts,{players:0,lands:0,mutations:0});
  console.log("FARM_NEON_OWNER_ROLLBACK PASS fields=6 credits=18,18,18,18,18,12 replay=one_receipt_per_field rolled_back=true");
 } finally {
  delete globalThis.neonQA; globalThis.fetch=origFetch; await client.end().catch(()=>{});
 }
}
run().catch(err=>{
 const code=err?.cause?.code??err?.code;
 console.log("FARM_NEON_OWNER_ROLLBACK FAIL stage="+step+(/^[0-9A-Z]{5}$/.test(code??"")?" sqlstate="+code:""));
 process.exitCode=1;
});
