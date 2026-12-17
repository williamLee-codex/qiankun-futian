import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";

const host = "ep-dry-water-bimkql5d.c-5.ap-southeast-1.aws.neon.tech";
const owner = "8d4355a2-dd91-4392-b1f8-12b9ec52d4fc";
const ref = "xiaowei/farm-v2-b10-neon-farmer-20261217";
const project = "prj_yHLoOaazys2QKouxgRwWox4czYRy";
const { Client } = createRequire(new URL("../../../lib/db/package.json", import.meta.url))("pg") as typeof import("pg");
let stage = "guard";
const H = 3_600_000;
const at = Date.UTC(2026, 11, 13, 18); // Monday 02:00 Taiwan; maturity crosses the 05:00 day/week boundary.
const json = (v: unknown) => JSON.parse(JSON.stringify(v));
const guard = (value: unknown, reason: string) => { if (!value) throw new Error(reason); };
async function prove() {
  const e = process.env;
  guard(e.VERCEL_ENV === "preview" && e.NODE_ENV === "production" &&
    e.VERCEL_GIT_COMMIT_REF === ref && e.VERCEL_PROJECT_ID === project &&
    e.FARM_V2_TEST_ACTOR_ID === owner && e.FARM_V2_ENTRY_ENABLED === "0" &&
    e.FARM_V2_ATOMIC_POT_ENABLED === "0" && e.FARM_DB_CONNECTION_MODE === "direct" &&
    e.FARM_V2_PREVIEW_DB_HOST === host && !e.FARM_V2_PLATFORM_AUTOMATION_SECRET, "PREVIEW_SCOPE");
  const url = new URL(e.DATABASE_URL ?? "");
  guard(["postgres:", "postgresql:"].includes(url.protocol) && url.hostname === host &&
    url.username === "farm_v2_runtime" && url.password && url.pathname === "/neondb" &&
    !url.hash && (!url.port || url.port === "5432") &&
    [...url.searchParams.keys()].every(k => k === "sslmode" || k === "channel_binding") &&
    url.searchParams.getAll("sslmode").length === 1 &&
    ["require", "verify-full"].includes(url.searchParams.get("sslmode") ?? "") &&
    url.searchParams.getAll("channel_binding").length <= 1 &&
    (!url.searchParams.has("channel_binding") || url.searchParams.get("channel_binding") === "require"), "TEST_DB_URI");
  const binding = url.searchParams.has("channel_binding");
  url.search = "";
  const client = new Client({ connectionString: url.href, ssl: { rejectUnauthorized: true },
    enableChannelBinding: binding, connectionTimeoutMillis: 6000, query_timeout: 10000,
    application_name: "farm_b10_farmer_rollback_only" });
  try {
    stage = "assert_neon_scope";
    await client.connect();
    guard(client.connection.stream.encrypted && client.connection.stream.authorized, "TEST_DB_TLS");
    await client.query("BEGIN READ ONLY");
    try {
      const s = (await client.query(`select current_database()='neondb' and current_user='farm_v2_runtime'
        and current_setting('neon.project_id',true)='cool-heart-51218275'
        and current_setting('neon.branch_id',true)='br-billowing-star-bi0jjh9p' as target,
        exists (select 1 from pg_trigger where tgname='farm_v2_task_completed_farmer'
          and tgrelid='public.farm_v2_mutation'::regclass and tgenabled in ('O','A')) as farmer_trigger,
        case when to_regprocedure('public.farm_v2_task_snapshot(text,timestamp with time zone,text)') is null then false
          else has_function_privilege(current_user,to_regprocedure('public.farm_v2_task_snapshot(text,timestamp with time zone,text)'),'EXECUTE') end as can_read_history`)).rows[0];
      guard(s?.target, "WRONG_TEST_PROJECT");
      console.log("FARM_FARMER_NEON_SCOPE_OK canonical_trigger=" + s.farmer_trigger + " historical_snapshot_acl=" + s.can_read_history);
    } finally { await client.query("ROLLBACK"); }
    stage = "load_product";
    const { db, pool } = await import("@workspace/db");
    const { drizzle } = await import("drizzle-orm/node-postgres");
    const { farmAuthorityContext } = await import("../src/lib/farm-v2-authority-context");
    const { settleFarmV2Farmer } = await import("../src/lib/farm-v2-gameplay");
    const { sowFarmV2Land } = await import("../src/lib/farm-v2-sow");
    const { harvestFarmV2Land } = await import("../src/lib/farm-v2-harvest");
    const { createFarmerState } = await import("../../qiankun-farm/src/game/v2/farmerRuntime");
    const { createEmptyFarmWarehouse } = await import("../../qiankun-farm/src/game/v2/warehouseRuntime");
    const { createMissionState } = await import("../../qiankun-farm/src/game/v2/missionRuntime");
    const prefix = "b10-neon-farmer:" + randomUUID() + ":";
    const operationId = randomUUID();
    const tx0 = db.transaction;
    const flags = { FARM_V2_LINLANG_DISPLAY_ENABLED:"1", FARM_V2_LINLANG_GROWTH_BONUS_ENABLED:"1",
      FARM_V2_MANUAL_HARVEST_0051:"0", FARM_V2_ADDITIVE_HARVEST_ENABLED:"0", FARM_V2_LOCAL_COINS_ENABLED:"0",
      FARM_V2_RANK_CAPTURE_ENABLED:"0" };
    const savedEnv = Object.entries(flags).map(([key]) => [key,e[key]] as const);
    const q = (stmt: string, params: unknown[] = []) => client.query(stmt, params);
    const snapshot = async () => (await q(`select to_jsonb(p) AS player,
      (select jsonb_agg(to_jsonb(l) order by land_id) from public.farm_v2_land l where l.user_id=p.user_id) AS land
      from public.farm_v2_player_state p where user_id=$1`, [owner])).rows[0];
    const land = async () => (await q(`select lifecycle,planted_quantity,planted_at,matures_at
      from public.farm_v2_land where user_id=$1 and land_id=1`, [owner])).rows[0];
    const count = async () => (await q(`select count(*)::int n, count(*) filter(where transaction_state='COMPLETED')::int done
      from public.farm_v2_mutation where user_id=$1 and request_id like $2`, [owner,prefix+"%"])).rows[0];
    const auth = <T>(doIt:()=>Promise<T>) => farmAuthorityContext.run({ userId:owner, operationId, qualification:999 }, doIt);
    const settle = (requestId:string, now:number) => auth(() => settleFarmV2Farmer({ userId:owner, requestId:prefix+requestId, now }));
    const barrier = Error("ROLLBACK_ONLY");
    let before: Awaited<ReturnType<typeof snapshot>> | undefined;
    let output: Record<string, unknown> | undefined;
    try {
      await drizzle(client).transaction(async outer => {
        stage = "lock_test_actor";
        await q("SET LOCAL statement_timeout='8s'; SET LOCAL lock_timeout='2s'; SET LOCAL idle_in_transaction_session_timeout='10s'");
        assert.equal((await q("select 1 from public.farm_v2_player_state where user_id=$1 for update",[owner])).rowCount,1);
        assert.equal((await q("select 1 from public.farm_v2_land where user_id=$1 order by land_id for update",[owner])).rowCount,6);
        before = await snapshot();
        assert(before.land.every((v:{lifecycle:string;planted_quantity:number}) =>
          ["EMPTY","LOCKED"].includes(v.lifecycle) && v.planted_quantity === 0));
        assert.deepEqual(await count(),{n:0,done:0});
        assert.equal((await q(`insert into public.farm_v2_authorization_attempt(id,user_id,request_id,action,state)
          values($1,$2,$3,'B10_TEST_ROLLBACK','OPEN')`, [operationId,owner,prefix+"fence"])).rowCount,1);
        stage = "fixture";
        const warehouse = {
          ...createEmptyFarmWarehouse(),
          workshop: {
            pots:[1,2,3,4,5,6].map(species=>({id:"qa-pot"+species,species,grade:"神",displayed:true,acquiredAt:at-H})),
            decor:[{id:"qa-speed",catalogId:"DF001",slot:1,acquiredAt:at-H},{id:"qa-yield",catalogId:"DF050",slot:2,acquiredAt:at-H}],
            decorGallery:{DF001:1,DF050:1}, potGallery:{}, materials:{蘊靈砂:0,九霄玉髓:0}, decorMode:"manual",
          },
        };
        warehouse.seeds[1] = 40;
        const farmer = createFarmerState();
        assert.equal((await q(`update public.farm_v2_player_state set first_farm_entered_at=$2,
           warehouse_state=$3::jsonb,mission_state=$4::jsonb,farmer_state=$5::jsonb,pet_state='{}'
           where user_id=$1`,[owner,new Date(at-30*24*H),warehouse,createMissionState(at),
             {...farmer,entitled:true,enabledByLand:{...farmer.enabledByLand,1:true}}])).rowCount,1);
        assert.equal((await q("update public.farm_v2_land set lifecycle='EMPTY',access_active=true where user_id=$1 and land_id=1",[owner])).rowCount,1);
        // All maintained application mutations use savepoints on the same tested connection.
        // No network wallet, real player mutation, schema installation or commit is allowed.
        db.transaction = ((f: (tx: unknown) => Promise<unknown>) => outer.transaction(f)) as typeof db.transaction;
        Object.assign(e,flags);
        stage = "manual";
        await q("SAVEPOINT manual_fixture");
        const manualSow = json(await auth(() => sowFarmV2Land({userId:owner,requestId:prefix+"manual-sow",landId:1,now:new Date(at)})));
        const manualLand = await land();
        const maturity = manualLand.matures_at.getTime();
        assert.equal(maturity,at+Math.ceil(4*H*200/209));
        const m = {userId:owner,requestId:prefix+"manual-harvest",landId:1,now:new Date(maturity)};
        const manualHarvest = json(await auth(() => harvestFarmV2Land(m)));
        const manualPlayer = (await snapshot()).player;
        assert.deepEqual(json(await auth(() => harvestFarmV2Land(m))),manualHarvest);
        assert.equal(manualPlayer.warehouse_state.crops[1],20);
        assert.equal(manualPlayer.warehouse_state.linlangYieldV1.carryByLand["1"].hundredths,90);
        await q("ROLLBACK TO SAVEPOINT manual_fixture");
        await q("RELEASE SAVEPOINT manual_fixture");
        stage = "automatic";
        const autoSow = json(await settle("automatic-sow",at));
        assert.deepEqual(json(await settle("automatic-sow",at)),autoSow);
        assert.deepEqual(await land(),manualLand);
        const autoPlayer = (await snapshot()).player;
        assert.deepEqual(autoPlayer.warehouse_state.linlangYieldV1,manualSow.warehouse.linlangYieldV1);
        assert.equal(autoPlayer.warehouse_state.seeds[1],20);
        assert.deepEqual(autoSow.farmerActivity,[{event:"plant",species:1,quantity:20,occurredAt:at}]);
        const returnAt=maturity+4*H+1000;
        const autoHarvest=json(await settle("offline-rejoin",returnAt));
        assert.equal(autoHarvest.creditedQuantity,40);
        assert.deepEqual(autoHarvest.farmerActivity,[
          {event:"harvest",species:1,quantity:20,occurredAt:maturity},
          {event:"plant",species:1,quantity:20,occurredAt:maturity},
          {event:"harvest",species:1,quantity:20,occurredAt:maturity+4*H}]);
        assert.deepEqual(json(await settle("offline-rejoin",returnAt)),autoHarvest);
        const duplicate = await settle("offline-rejoin-new-id",returnAt);
        assert.equal(duplicate.creditedQuantity,0);
        assert.equal(duplicate.farmerActivity,undefined);
        const finalPlayer = (await snapshot()).player;
        assert.equal(finalPlayer.warehouse_state.crops[1],40);
        assert.equal(finalPlayer.warehouse_state.seeds[1],0);
        assert.deepEqual(finalPlayer.warehouse_state.linlangYieldV1.carryByLand["1"], manualPlayer.warehouse_state.linlangYieldV1.carryByLand["1"]);
        assert.deepEqual(await count(),{n:3,done:3});
        stage = "canonical_cutover";
        const canRead = (await q(`select case when to_regprocedure('public.farm_v2_task_snapshot(text,timestamp with time zone,text)') is null then false
          else has_function_privilege(current_user,to_regprocedure('public.farm_v2_task_snapshot(text,timestamp with time zone,text)'),'EXECUTE') end as allowed`)).rows[0]?.allowed;
        let canonicalHistoricalCounts = false;
        if (canRead) {
          const taskState = async (t:number) => (await q("select public.farm_v2_task_snapshot($1,$2,'ready') AS state",[owner,new Date(t)])).rows[0].state;
          const old = await taskState(at), next = await taskState(returnAt);
          assert.equal(old.weeklyKey,"2026-12-07"); assert.equal(next.weeklyKey,"2026-12-14");
          assert.equal(old.dailyKey,"2026-12-13"); assert.equal(next.dailyKey,"2026-12-14");
          assert.equal(old.daily.find((a:{id:string})=>a.id==="plant").progress,1);
          assert.equal(old.daily.find((a:{id:string})=>a.id==="harvest").progress,0);
          assert.equal(next.daily.find((a:{id:string})=>a.id==="plant").progress,1);
          assert.equal(next.daily.find((a:{id:string})=>a.id==="harvest").progress,1);
          canonicalHistoricalCounts=true;
        }
        output={growthManualAutoIdentical:true,legalHarvestCarryIdentical:true,cutoverActivityTimestamps:true,canonicalHistoricalCounts,duplicateNoStockChange:true,seedsDebited:40,cropsCredited:40,automaticReceipts:3};
        throw barrier;
      });
      throw Error("NO_ROLLBACK");
    } catch (error) { if (error !== barrier) throw error; }
    finally {
      db.transaction=tx0;
      for (const [key,value] of savedEnv) if (value===undefined) delete e[key]; else e[key]=value;
      await pool.end();
    }
    stage = "compare_after_rollback";
    assert.deepEqual(await snapshot(),before);
    assert.deepEqual(await count(),{n:0,done:0});
    assert.equal((await q("select 1 from public.farm_v2_authorization_attempt where id=$1",[operationId])).rowCount,0);
    console.log("FARM_FARMER_NEON_ROLLBACK_PASS "+JSON.stringify({...output,testActorRestored:true}));
  } finally { await client.end(); }
}
await prove().catch(error => {
  const code = typeof error?.code === "string" && /^[A-Z0-9_]{3,50}$/.test(error.code) ? error.code :
    typeof error?.message === "string" && /^[A-Z0-9_]{3,99}$/.test(error.message) ? error.message : error?.name || "UNEXPECTED";
  console.error("FARM_FARMER_NEON_FAILURE stage="+stage+" code="+code);
  process.exitCode=1;
});
