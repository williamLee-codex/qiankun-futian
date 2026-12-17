import assert from "node:assert/strict";
import {getVercelOidcToken} from "@vercel/oidc";
import pack from "@sparticuz/chromium";
import {chromium} from "playwright-core";

const farm = "https://farm-v2-integration-release-c6f3778-bjiogz6ur.vercel.app";
const core = "https://farm-v2-test-core-20261216-7xh5c7xda-williamlee-codexs-projects.vercel.app";
const expires = Date.parse("2026-12-17T00:33:54.622Z");
const env=process.env;
const actor=env.FARM_V2_TEST_ACTOR_ID;
const bridge=env.FARM_V2_BRIDGE_SHARED_SECRET;
const credential=/^fvs1\.[A-Za-z0-9_-]{43}$/;
let stage="scope";
function guard() {
  assert.equal(env.VERCEL_ENV,"preview");
  assert.equal(env.VERCEL_PROJECT_ID,"prj_yHLoOaazys2QKouxgRwWox4czYRy");
  assert.equal(env.VERCEL_GIT_COMMIT_REF,"xiaowei/farm-v2-oh-hosted-browser-proof-20261217");
  assert.equal(env.FARM_V2_ENTRY_ENABLED,"0");
  assert.equal(env.FARM_V2_ATOMIC_POT_ENABLED,"0");
  assert(!env.FARM_V2_PLATFORM_AUTOMATION_SECRET);
  assert(/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(actor??""));
  assert(/^[a-f0-9]{64}$/.test(bridge??""));
  assert(Date.now()<expires && expires-Date.now()<=30*60_000);
}
async function run() {
  guard();
  stage="trusted_preview_oidc";
  const oidc=await getVercelOidcToken();
  assert(typeof oidc==="string" && oidc.length>50);
  const identityHeader={"x-vercel-trusted-oidc-idp-token":oidc};
  const corePost=(path,body)=>fetch(core+path,{method:"POST",redirect:"error",cache:"no-store",signal:AbortSignal.timeout(18000),headers:{...identityHeader,"content-type":"application/json","x-farm-v2-shared-secret":bridge},body:JSON.stringify(body)});
  const nativeRead=(bearer)=>fetch(farm+"/api/farm/v2/state",{redirect:"error",cache:"no-store",signal:AbortSignal.timeout(12000),headers:{...identityHeader,...(bearer?{authorization:"Bearer "+bearer}:{})}});
  stage="wait_for_exact_farm_preview";
  let ready=false;
  for(let i=0;i<30&&!ready;i++) {
    const r=await fetch(farm+"/api/healthz/ready",{headers:identityHeader,redirect:"error",signal:AbortSignal.timeout(8000)}).catch(()=>null);
    ready=r?.status===200;
    if(!ready) await new Promise(resolve=>setTimeout(resolve,4000));
  }
  assert(ready);
  stage="anonymous_state";
  const anon=await nativeRead();
  stage+=":"+String(anon.status);
  assert.equal(anon.status,401);
  stage="browser_binary";
  const browser=await chromium.launch({headless:true,args:pack.args,executablePath:await pack.executablePath(),timeout:25000});
  try {
    for(const viewport of [{width:390,height:844}]) {
      const suffix=`:${viewport.width}`;
      stage="core_fixture"+suffix;
      const fixture=await corePost("/api/replit/farm-v2/preview-fixture",{});
      stage+=":"+String(fixture.status);
      assert.equal(fixture.status,200);
      stage="core_fixture_payload"+suffix;
      const {launchToken}=await fixture.json();
      assert(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(launchToken??""));
      stage="mobile_chromium_context"+suffix;
      const context=await browser.newContext({viewport,serviceWorkers:"block"});
      let session;
      try {
        stage="mobile_chromium_network"+suffix;
        await context.route("**/*",async route=>{
          if (new URL(route.request().url()).origin!==farm) return route.abort();
          await route.continue({headers:{...route.request().headers(),...identityHeader}});
        });
        stage="mobile_chromium_page"+suffix;
        const page=await context.newPage();
        stage="mobile_chromium_init"+suffix;
        await page.addInitScript(({expected,launch})=>{
          if (location.origin!==expected||!["/","/farm-v2/"].includes(location.pathname)) return;
          const u=new URL(location.href);
          u.searchParams.set("launchToken",launch);
          history.replaceState(null,"",u);
        },{expected:farm,launch:launchToken});
        const sessionResponse=page.waitForResponse(r=>new URL(r.url()).pathname==="/api/farm/v2/session"&&r.request().method()==="POST",{timeout:30000});
        const stateResponse=page.waitForResponse(r=>new URL(r.url()).pathname==="/api/farm/v2/state"&&r.request().method()==="GET",{timeout:30000});
        sessionResponse.catch(()=>{}); stateResponse.catch(()=>{});
        stage="preview_UI"+suffix;
        const main=await page.goto(farm+"/",{waitUntil:"domcontentloaded",timeout:28000});
        stage+=":"+String(main?.status());
        assert.equal(main?.status(),200);
        stage="browser_session_exchange"+suffix;
        const exchange=await sessionResponse;
        stage+=":"+String(exchange.status());
        assert.equal(exchange.status(),200);
        const exchangeBody=await exchange.json();
        assert(credential.test(exchangeBody.sessionToken??""));
        session=exchangeBody.sessionToken;
        assert.equal(exchangeBody.userId,actor);
        stage="browser_actor_state"+suffix;
        const state=await stateResponse;
        stage+=":"+String(state.status());
        if(state.status()!==200) { const err=(await state.json().catch(()=>({}))).error; if(typeof err==="string"&&/^[A-Z0-9_]{1,80}$/.test(err)) stage+=":"+err; }
        assert.equal(state.status(),200);
        const game=await state.json();
        assert.equal(game.player.userId,actor);
        assert.deepEqual(game.lands.map(x=>x.landId),[1,2,3,4,5,6]);
        assert.equal(new URL(page.url()).searchParams.has("launchToken"),false);
        stage="open_plot_dialog"+suffix;
        const fields=page.locator("button[data-farm-plot]");
        await fields.last().waitFor({state:"visible",timeout:15000});
        assert.equal(await fields.count(),6);
        await page.locator('button[data-farm-plot="2"]').click({timeout:10000});
        await page.locator(".farm-v2-field-dialog .farm-v2-field-card").waitFor({state:"visible",timeout:10000});
      } finally {
        await context.close().catch(()=>{});
        if(session) {
          const revoke=await corePost("/api/replit/farm-v2/session",{launchToken:session,action:"revoke"});
          assert.equal(revoke.status,200);
          assert.equal((await revoke.json()).revoked,true);
          assert.equal((await nativeRead(session)).status,401);
        }
      }
      console.log("OH_BROWSER_PASS width="+viewport.width+" native_state=200 anonymous=401 revoked=401");
    }
  } finally { await browser.close(); }
}
try { await run(); } catch {
  console.error("OH_BROWSER_FAIL stage="+stage);
  process.exitCode=1;
}