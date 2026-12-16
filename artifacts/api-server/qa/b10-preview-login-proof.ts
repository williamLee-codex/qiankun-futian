import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { farmV2PlatformFetch } from "../src/lib/farm-v2-platform-fetch";
import { requestFarmV2PlatformSession } from "../src/lib/farm-v2-platform";
import { requireFarmV2LaunchIdentity } from "../src/middlewares/farm-v2-launch-auth";

const core = "https://farm-v2-test-core-20261216-69081b75w-williamlee-codexs-projects.vercel.app";
const host = "ep-dry-water-bimkql5d.c-5.ap-southeast-1.aws.neon.tech";
const ref = "xiaowei/farm-v2-b10-capabilities-browser-proof-20261216";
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
    const {default:express}=await import("express");
    const {resolve:resolveStatic}=await import("node:path");
    const staticApp=express();
    staticApp.use(express.static(resolveStatic("artifacts/qiankun-farm/dist/public"),{dotfiles:"deny",index:"index.html"}));
    const server=createServer((req,res)=>{
      const path=new URL(req.url??"/","http://127.0.0.1").pathname;
      if(req.socket.remoteAddress!=="127.0.0.1"){res.statusCode=404;return void res.end();}
      if(!path.startsWith("/api/")) {
        if(req.method==="GET"||req.method==="HEAD") return staticApp(req,res);
        res.statusCode=405;return void res.end();
      }
      const knownRead=req.method==="GET" && ["/api/farm/v2/state","/api/farm/v2/tasks","/api/farm/v2/capabilities","/api/farm/v2/bonuses"].includes(path);
      if(!knownRead && !(req.method==="POST" && path==="/api/farm/v2/session")){
        res.statusCode=404;return void res.end();
      }
      app(req,res);
    });
    try {
      await new Promise<void>((resolve,reject)=>{server.once("error",reject);server.listen(0,"127.0.0.1",resolve);});
      const address=server.address();
      assert(address && typeof address!=="string" && address.address==="127.0.0.1");
      const origin="http://127.0.0.1:"+address.port;
      e.FARM_V2_ALLOWED_ORIGIN=origin;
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
      stage="native_chromium_start";
      const {resolve}=await import("node:path");
      const {pathToFileURL}=await import("node:url");
      const qaRequire=createRequire(pathToFileURL(resolve(".qa-browser-deps/package.json")));
      stage="native_chromium_module_load";
      const {chromium}=qaRequire("playwright-core");
      const imported=qaRequire("@sparticuz/chromium");
      const pack=imported.default??imported;
      assert.equal(typeof pack.executablePath,"function");
      stage="native_chromium_unpack";
      const executablePath=await pack.executablePath();
      stage="native_chromium_process";
      const launchBrowser=()=>chromium.launch({headless:true,args:pack.args,executablePath,timeout:20000}).catch(error=>{
        const m=String(error?.message??"").match(/lib[A-Za-z0-9_.+-]+\.so(?:\.\d+)*/);
        if(m) console.error("FARM_B10_BROWSER_MISSING_LIBRARY "+m[0]);
        else if(/timeout/i.test(String(error?.message??""))) console.error("FARM_B10_BROWSER_PROCESS_TIMEOUT");
        else console.error("FARM_B10_BROWSER_PROCESS_FAILED");
        throw error;
      });
      for(const viewport of [{width:1366,height:768},{width:393,height:852}]) {
        const browser=await launchBrowser();
        try {
          stage="native_chromium_login_"+viewport.width;
          const fixture=await farmV2PlatformFetch(new URL("/api/replit/farm-v2/preview-fixture",core),{
            method:"POST",headers:{"content-type":"application/json","x-farm-v2-shared-secret":e.FARM_V2_BRIDGE_SHARED_SECRET!},
            body:"{}",signal:AbortSignal.timeout(18000),cache:"no-store"
          });
          if(fixture.status!==200) stage+="_http_"+fixture.status;
          assert.equal(fixture.status,200);
          const entry=await fixture.json();
          assert.equal(typeof entry.launchToken,"string");
          const context=await browser.newContext({viewport,serviceWorkers:"block"});
          let browserSession: string | undefined;
          const sessionAudit: Promise<unknown>[]=[];
          try {
            await context.route("**/*",route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
            const page=await context.newPage();
            page.on("response",response=>{
              if(response.url()!==origin+"/api/farm/v2/session"||response.request().method()!=="POST"||!response.ok())return;
              sessionAudit.push(response.json().then(body=>{if(body.userId===actor&&/^fvs1\.[A-Za-z0-9_-]{43}$/.test(body.sessionToken))browserSession=body.sessionToken;}).catch(()=>{}));
            });
            const waitState=page.waitForResponse((r)=>new URL(r.url()).origin===origin&&new URL(r.url()).pathname==="/api/farm/v2/state"&&r.request().method()==="GET",{timeout:20000});
            const waitCapabilities=page.waitForResponse(r=>new URL(r.url()).pathname==="/api/farm/v2/capabilities"&&new URL(r.url()).origin===origin,{timeout:20000});
            await page.goto(origin+"/?launchToken="+encodeURIComponent(entry.launchToken),{waitUntil:"domcontentloaded",timeout:20000});
            const capResponse=await waitCapabilities;
            stage="browser_capabilities_http_"+capResponse.status()+"_"+viewport.width;
            assert.equal(capResponse.status(),200);
            assert.equal(typeof (await capResponse.json()).linlang.commerce,"boolean");
            const stateResponse=await waitState;
            assert.equal(stateResponse.status(),200);
            const browserState=await stateResponse.json();
            assert.equal(browserState.player.userId,actor);
            assert.deepEqual(browserState.lands.map((field:{landId:number})=>field.landId),[1,2,3,4,5,6]);
            assert.equal(new URL(page.url()).searchParams.has("launchToken"),false);
            stage="native_chromium_field_dialog_"+viewport.width;
            const fields=page.locator("button[data-farm-plot]");
            await fields.last().waitFor({state:"visible",timeout:15000});
            assert.equal(await fields.count(),6);
            await page.locator('button[data-farm-plot="2"]').click({timeout:10000});
            await page.locator(".farm-v2-field-dialog .farm-v2-field-card").waitFor({state:"visible",timeout:10000});
            await Promise.allSettled(sessionAudit);
            assert(browserSession);
          } finally {
            await Promise.allSettled(sessionAudit);
            await context.close().catch(()=>{});
            if(browserSession){
              const revoked=await requestFarmV2PlatformSession(browserSession,"revoke");
              assert("revoked" in revoked && revoked.revoked===true);
            }
          }
          console.log("FARM_B10_BROWSER_VIEW_PASS width="+viewport.width);
        } finally { await browser.close(); }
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
  console.log("FARM_B10_CAPABILITIES_BROWSER PASS canonical_task_status="+classification+" revoked=true loopback_state_http=200 task_http=200 native_fields=6 entry_timestamp_stable=true desktop=pass mobile=pass capabilities_http=200");
}
await prove().catch(()=>{
  console.error("FARM_B10_NEON_BROWSER FAIL stage="+stage);
  process.exitCode = 1;
});
