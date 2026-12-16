import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { farmV2PlatformFetch } from "../src/lib/farm-v2-platform-fetch";
import { requestFarmV2PlatformSession } from "../src/lib/farm-v2-platform";
import { requireFarmV2LaunchIdentity } from "../src/middlewares/farm-v2-launch-auth";

const core = "https://farm-v2-test-core-20261216-60mdmtzyt-williamlee-codexs-projects.vercel.app";
const host = "ep-dry-water-bimkql5d.c-5.ap-southeast-1.aws.neon.tech";
const ref = "xiaowei/farm-v2-b10-neon-manual-carry-20261216";
const project = "prj_yHLoOaazys2QKouxgRwWox4czYRy";
const { Client } = createRequire(new URL("../../../lib/db/package.json", import.meta.url))("pg") as typeof import("pg");
let stage = "guard";
async function prove() {
  const e = process.env;
  assert.equal(e.VERCEL_ENV, "preview");
  assert.equal(e.NODE_ENV, "production");
  assert(!e.FARM_DB_CA_FILE);
  assert(e.FARM_V2_MANUAL_HARVEST_0051!=="1");
  assert(e.FARM_V2_LOCAL_COINS_ENABLED!=="1");
  assert(e.FARM_V2_LINLANG_DISPLAY_ENABLED!=="1");
  assert.equal(e.VERCEL_GIT_COMMIT_REF, ref);
  assert.equal(e.VERCEL_PROJECT_ID, project);
  assert.equal(e.FARM_V2_ENTRY_ENABLED, "0");
  assert.equal(e.FARM_V2_ATOMIC_POT_ENABLED, "0");
  assert.equal(e.FARM_DB_CONNECTION_MODE, "direct");
  assert.equal(e.FARM_V2_PREVIEW_DB_HOST, host);
  assert(!e.FARM_V2_PLATFORM_AUTOMATION_SECRET);
  const actor = e.FARM_V2_TEST_ACTOR_ID;
  assert(/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(actor ?? ""));
  assert(/^[a-f0-9]{64}$/.test(e.FARM_V2_BRIDGE_SHARED_SECRET ?? ""));
  const endpoint = new URL(e.DATABASE_URL ?? "");
  assert(["postgres:", "postgresql:"].includes(endpoint.protocol) &&
    endpoint.hostname === host && endpoint.pathname === "/neondb" &&
    endpoint.username === "farm_v2_runtime" && endpoint.password &&
    !endpoint.hash && (!endpoint.port || endpoint.port === "5432"));
  assert([...endpoint.searchParams.keys()].every((key) => ["sslmode", "channel_binding"].includes(key)));
  assert(endpoint.searchParams.getAll("sslmode").length === 1 &&
    ["require", "verify-full"].includes(endpoint.searchParams.get("sslmode") ?? ""));
  const binding = endpoint.searchParams.getAll("channel_binding");
  assert(binding.length === 0 || (binding.length === 1 && binding[0] === "require"));
  endpoint.search = "";
  const client = new Client({connectionString: endpoint.href, ssl: {rejectUnauthorized: true},
    enableChannelBinding: binding.length === 1, connectionTimeoutMillis: 6000, query_timeout: 7000,
    application_name: "farm_v2_login_tasks_read_only"});
  const priorCore = e.PLATFORM_BASE_URL;
  e.PLATFORM_BASE_URL = core;
  const verifyIdentity = async (credential: string) => {
    let advanced = false;
    let error: unknown;
    const res = {locals: {}, code: 0, status(code: number) { this.code = code; return this; }, json() { return this; }};
    await requireFarmV2LaunchIdentity(
      {method:"GET",path:"/tasks",header:(name:string)=>name.toLowerCase()==="authorization" ? "Bearer "+credential : undefined} as never,
      res as never,
      (err?: unknown)=>{error=err;advanced=!err;},
    );
    if (error) throw error;
    return {advanced,status:res.code,actor:(res.locals as {authenticatedUserId?:string}).authenticatedUserId};
  };
  let session: string | undefined;
  let inTransaction = false;
  let classification = "not_checked";
  try {
    stage = "neon_identity_read_only";
    await client.connect();
    assert(client.connection.stream.encrypted === true && client.connection.stream.authorized === true);
    await client.query("BEGIN READ ONLY");
    inTransaction = true;
    const check = await client.query("select current_database()='neondb' and current_user='farm_v2_runtime' and current_setting('neon.project_id',true)='cool-heart-51218275' and current_setting('neon.branch_id',true)='br-billowing-star-bi0jjh9p' as target");
    assert(check.rows[0]?.target === true);
    stage = "core_test_actor_launch";
    const launch = await farmV2PlatformFetch(new URL("/api/replit/farm-v2/preview-fixture",core),{
      method:"POST",headers:{"content-type":"application/json","x-farm-v2-shared-secret":e.FARM_V2_BRIDGE_SHARED_SECRET!},
      body:"{}",signal:AbortSignal.timeout(18000),cache:"no-store"
    });
    if (!launch.ok) {stage += "_http_"+launch.status; throw Error("launch did not complete");}
    const entry = await launch.json() as {launchToken?:string};
    assert(typeof entry.launchToken === "string");
    stage = "native_session_exchange";
    const exchange = await requestFarmV2PlatformSession(entry.launchToken,"exchange");
    assert("sessionToken" in exchange && typeof exchange.sessionToken === "string");
    session = exchange.sessionToken;
    assert.equal(exchange.userId,actor);
    stage = "maintained_read_identity";
    const identity=await verifyIdentity(session);
    assert.equal(identity.advanced,true);
    assert.equal(identity.actor,actor);
    await client.query("ROLLBACK");
    inTransaction=false;
    stage="native_rollback_trade_prepare";
    const {db,pool}=await import("@workspace/db");
    const {drizzle}=await import("drizzle-orm/node-postgres");
    const {sowFarmV2Land}=await import("../src/lib/farm-v2-sow");
    const {harvestFarmV2Land}=await import("../src/lib/farm-v2-harvest");
    const {stampFarmHarvestBatch}=await import("../../qiankun-farm/src/game/v2/farmHarvestCarry");
    const priorHarvest=e.FARM_V2_MANUAL_HARVEST_0051;
    assert(e.FARM_V2_TALISMAN_ENABLED!=="1");
    const {randomUUID}=await import("node:crypto");
    const owner=actor!;
    const sowId="b10-rollback-sow-"+randomUUID(),harvestId="b10-rollback-harvest-"+randomUUID();
    const read=async()=> (await client.query(
      "SELECT p.warehouse_state, p.updated_at, l.lifecycle, l.version, l.planted_quantity,"+
      "(SELECT count(*)::int FROM public.farm_v2_mutation WHERE user_id=$1 AND request_id IN ($2,$3)) AS receipts "+
      "FROM public.farm_v2_player_state p JOIN public.farm_v2_land l ON l.user_id=p.user_id AND l.land_id=1 "+
      "WHERE p.user_id=$1",[owner,sowId,harvestId])).rows[0];
    const original=db.transaction;
    const rollbackMarker=Error("PROOF_ROLLBACK_REQUESTED");
    let evidence: {quantity:number;receipts:number}|undefined, baseline: any;
    try {
      // Outer transaction on one pinned client. Native domain transactions
      // use savepoints here, not a second connection that could commit.
      const isolated=drizzle(client);
      await isolated.transaction(async outer=>{
        await client.query("SET LOCAL statement_timeout='8s'; SET LOCAL lock_timeout='2s'; SET LOCAL idle_in_transaction_session_timeout='10s'");
        await client.query("SELECT 1 FROM public.farm_v2_player_state WHERE user_id=$1 FOR UPDATE",[owner]);
        await client.query("SELECT 1 FROM public.farm_v2_land WHERE user_id=$1 AND land_id=1 FOR UPDATE",[owner]);
        baseline=await read();
        assert(baseline?.warehouse_state?.seeds?.["1"]===0 && baseline.warehouse_state.crops?.["1"]===0);
        assert.equal(baseline.lifecycle,"EMPTY");
        assert.equal(baseline.planted_quantity,0);
        assert.equal(baseline.receipts,0);
        assert.equal(await client.query("UPDATE public.farm_v2_player_state SET warehouse_state=jsonb_set(warehouse_state,'{seeds,1}','20') WHERE user_id=$1",[owner]).then(r=>r.rowCount),1);
        db.transaction=((fn: (tx:unknown)=>Promise<unknown>)=>outer.transaction(fn)) as typeof db.transaction;
        stage="native_neon_sow_and_replay";
        const now=Date.now();
        const sowInput={userId:owner,landId:1,requestId:sowId,now:new Date(now)};
        const sown=await sowFarmV2Land(sowInput);
        assert.equal(sown.warehouse.seeds[1],0);
        assert.equal((await read()).lifecycle,"GROWING");
        assert.equal((await read()).planted_quantity,20);
        assert.deepEqual(JSON.parse(JSON.stringify(await sowFarmV2Land(sowInput))),JSON.parse(JSON.stringify(sown)));
        assert.equal((await read()).receipts,1);
        stage="native_neon_carry_fixture";
        const stamped=stampFarmHarvestBatch({
          ...sown.warehouse, harvestSettlementV1:{batchByLand:{},carryByLand:{1:48}},
        },{landId:1,plantedAt:now},3,1);
        assert.equal((await client.query("UPDATE public.farm_v2_player_state SET warehouse_state=$2::jsonb WHERE user_id=$1",[owner,JSON.stringify(stamped)])).rowCount,1);
        e.FARM_V2_MANUAL_HARVEST_0051="1";
        stage="native_neon_manual_carry_and_replay";
        // Advance only the supplied test clock, not the database or any live schedule.
        const harvestInput={userId:owner,landId:1,requestId:harvestId,now:new Date(now+6*3600000)};
        const harvested=await harvestFarmV2Land(harvestInput);
        assert.equal(harvested.creditedQuantity,121);
        assert.deepEqual(harvested.harvestCarry,{landId:1,cropHundredths:12080,carryIn:48,carryOut:28,creditedQuantity:121});
        assert.equal(harvested.warehouse.crops[1],harvested.creditedQuantity);
        e.FARM_V2_MANUAL_HARVEST_0051="0";
        assert.deepEqual(JSON.parse(JSON.stringify(await harvestFarmV2Land(harvestInput))),JSON.parse(JSON.stringify(harvested)));
        const after=await read();
        assert.equal(after.warehouse_state.crops["1"],harvested.creditedQuantity);
        assert.equal(after.lifecycle,"EMPTY");
        assert.equal(after.warehouse_state.harvestSettlementV1.carryByLand["1"],28);
        assert.equal(after.warehouse_state.harvestSettlementV1.batchByLand["1"],undefined);
        assert.equal(Number(after.version),Number(baseline.version)+2);
        const {rows}=await client.query("SELECT transaction_state FROM public.farm_v2_mutation WHERE user_id=$1 AND request_id IN ($2,$3)",[owner,sowId,harvestId]);
        assert.equal(rows.length,2);
        assert(rows.every(r=>r.transaction_state==="COMPLETED"));
        evidence={quantity:harvested.creditedQuantity,receipts:2};
        throw rollbackMarker;
      }).catch(err=>{if(err!==rollbackMarker)throw err;});
      stage="native_neon_verify_rollback";
      assert(evidence && baseline);
      await client.query("BEGIN READ ONLY");
      inTransaction=true;
      assert.deepEqual(await read(),baseline);
      await client.query("ROLLBACK");
      inTransaction=false;
      classification="manual_0051_carry_rollback_verified";
      console.log("FARM_B10_NEON_MANUAL_CARRY_RECEIPTS receipts="+evidence.receipts+" credited="+evidence.quantity+" carry_hundredths=28 replay_exact=true rollback_exact=true");
    } finally {
      if(priorHarvest===undefined) delete e.FARM_V2_MANUAL_HARVEST_0051;
      else e.FARM_V2_MANUAL_HARVEST_0051=priorHarvest;
      db.transaction=original;
      await pool.end();
    }

    stage = "revoke_and_replay";
    const revoked = await requestFarmV2PlatformSession(session,"revoke");
    assert("revoked" in revoked && revoked.revoked === true);
    const replay = await verifyIdentity(session);
    assert(!replay.advanced && replay.status === 401);
    session = undefined;
  } finally {
    if (inTransaction) await client.query("ROLLBACK").catch(()=>{});
    if (session) await requestFarmV2PlatformSession(session,"revoke").catch(()=>{});
    if (priorCore === undefined) delete e.PLATFORM_BASE_URL;
    else e.PLATFORM_BASE_URL = priorCore;
    await client.end().catch(()=>{});
  }
  console.log("FARM_B10_NEON_MANUAL_CARRY PASS result="+classification+" revoked=true");
}
await prove().catch(()=>{
  console.error("FARM_B10_NEON_BROWSER FAIL stage="+stage);
  process.exitCode = 1;
});
