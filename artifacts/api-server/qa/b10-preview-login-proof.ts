import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { farmV2PlatformFetch } from "../src/lib/farm-v2-platform-fetch";
import { requestFarmV2PlatformSession } from "../src/lib/farm-v2-platform";
import { requireFarmV2LaunchIdentity } from "../src/middlewares/farm-v2-launch-auth";

const core = "https://farm-v2-test-core-20261216-3hqks2gqd-williamlee-codexs-projects.vercel.app";
const host = "ep-dry-water-bimkql5d.c-5.ap-southeast-1.aws.neon.tech";
const ref = "xiaowei/farm-v2-b10-preview-http-proof-20261216";
const project = "prj_yHLoOaazys2QKouxgRwWox4czYRy";
const { Client } = createRequire(new URL("../../../lib/db/package.json", import.meta.url))("pg") as typeof import("pg");
let stage = "guard";
async function prove() {
  const e = process.env;
  assert.equal(e.VERCEL_ENV, "preview");
  assert.equal(e.NODE_ENV, "production");
  assert(!e.FARM_DB_CA_FILE);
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
    inTransaction = false;
    stage = "native_loopback_app";
    const {createServer}=await import("node:http");
    const {default:app}=await import("../src/app");
    const {pool} = await import("@workspace/db");
    const {farmAuthorityPool} = await import("../src/lib/farm-v2-authority");
    const server=createServer((req,res)=>{
      const path=req.url;
      if (req.method!=="GET" || !["/api/farm/v2/state","/api/farm/v2/tasks"].includes(path ?? "")
        || req.socket.remoteAddress!=="127.0.0.1") {
        res.statusCode=404; return void res.end();
      }
      app(req,res);
    });
    try {
      await new Promise<void>((resolve,reject)=>{server.once("error",reject);server.listen(0,"127.0.0.1",resolve);});
      const address=server.address();
      assert(address && typeof address!=="string" && address.address==="127.0.0.1");
      const origin="http://127.0.0.1:"+address.port;
      const get=(path:string,token?:string)=>fetch(origin+path,{headers:token?{authorization:"Bearer "+token}:{},redirect:"error",signal:AbortSignal.timeout(19000)});
      stage="loopback_default_closed";
      const disabled=await get("/api/farm/v2/state",session);
      assert.equal(disabled.status,503);
      assert.equal((await disabled.json()).error,"FARM_V2_ENTRY_DISABLED");
      // Scope the ordinary product flag to this build process. No HTTP artifact
      // or reachable listener is deployed. Product authentication stays on.
      e.FARM_V2_ENTRY_ENABLED="1";
      stage="loopback_reject_anonymous";
      const anonymous=await get("/api/farm/v2/state");
      assert.equal(anonymous.status,401);
      const snapshot=async()=>{
        const response=await get("/api/farm/v2/state",session);
        if(!response.ok) {
          const error=(await response.json().catch(()=>({}))).error;
          stage+="_http_"+response.status+(/^[A-Z0-9_]{1,80}$/.test(error??"")?"_"+error:"");
          throw Error("native state failed");
        }
        return await response.json();
      };
      stage="native_state_http";
      const first=await snapshot(),second=await snapshot();
      assert.equal(first.player.userId,actor);
      assert.equal(first.player.effectivePaidCrystals,0);
      assert(Number.isFinite(Date.parse(first.player.firstFarmEnteredAt)));
      assert.equal(first.player.firstFarmEnteredAt,second.player.firstFarmEnteredAt);
      assert.deepEqual(first.lands.map((field:{landId:number})=>field.landId),[1,2,3,4,5,6]);
      assert.deepEqual(second.lands.map((field:{landId:number})=>field.landId),[1,2,3,4,5,6]);
      stage="native_tasks_http";
      const priorStart=e.FARM_V2_TASKS_START_AT;
      try {
        delete e.FARM_V2_TASKS_START_AT;
        const legacy=await get("/api/farm/v2/tasks",session);
        assert.equal(legacy.status,200);
        assert.equal((await legacy.json()).status,"legacy");
        // An already elapsed Sunday 21:00 UTC, only in this isolated process.
        e.FARM_V2_TASKS_START_AT="2026-12-13T21:00:00Z";
        const task=await get("/api/farm/v2/tasks",session);
        assert.equal(task.status,200);
        const body=await task.json();
        assert.equal(body.status,"ready");
        assert.equal(body.weekly.length,7);
      } finally {
        if(priorStart===undefined) delete e.FARM_V2_TASKS_START_AT;
        else e.FARM_V2_TASKS_START_AT=priorStart;
      }
      classification="ready";
    } finally {
      e.FARM_V2_ENTRY_ENABLED="0";
      server.closeAllConnections();
      await new Promise<void>(resolve=>server.close(()=>resolve()));
      await Promise.allSettled([pool.end(),farmAuthorityPool.end()]);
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
  console.log("FARM_B10_PREVIEW_HTTP PASS canonical_task_status="+classification+" revoked=true loopback_state_http=200 task_http=200 native_fields=6 entry_timestamp_stable=true");
}
await prove().catch(()=>{
  console.error("FARM_B10_PREVIEW_HTTP FAIL stage="+stage);
  process.exitCode = 1;
});
