import assert from "node:assert/strict";
import {createHmac} from "node:crypto";
import {getVercelOidcToken} from "@vercel/oidc";
import pack from "@sparticuz/chromium";
import {chromium} from "playwright-core";
const farm="https://farm-v2-integration-release-c6f3778-88otm7k9c.vercel.app";
const deadline=Date.parse("2026-12-17T00:42:53.418Z");
const e=process.env, access="/api/oh/access", state="/api/farm/v2/state", session="/api/farm/v2/session";
let stage="guard";
async function run() {
  assert.equal(e.VERCEL_ENV,"preview"); assert.equal(e.VERCEL_PROJECT_ID,"prj_yHLoOaazys2QKouxgRwWox4czYRy");
  assert.equal(e.VERCEL_GIT_COMMIT_REF,"xiaowei/farm-v2-oh-ticket-proof-20261217");
  assert.equal(e.FARM_V2_ENTRY_ENABLED,"0"); assert.equal(e.FARM_V2_ATOMIC_POT_ENABLED,"0");
  assert(!e.FARM_V2_PLATFORM_AUTOMATION_SECRET); assert(/^[a-f0-9]{64}$/.test(e.FARM_V2_BRIDGE_SHARED_SECRET??""));
  assert(Date.now()<deadline&&deadline-Date.now()<=30*60_000);
  const ticket=createHmac("sha256",e.FARM_V2_BRIDGE_SHARED_SECRET).update("farm-oh-neon-preview-20261217-v1:"+deadline).digest("base64url");
  const oidc={"x-vercel-trusted-oidc-idp-token":await getVercelOidcToken()};
  const request=(path,init={})=>fetch(farm+path,{redirect:"error",cache:"no-store",signal:AbortSignal.timeout(28000),...init,headers:{...oidc,...init.headers}});
  stage="ready"; let ready=false;
  for(let i=0;i<30&&!ready;i++){
    const r=await request("/api/healthz/ready",{signal:AbortSignal.timeout(8000)}).catch(()=>null);
    ready=r?.status===200;
    if(!ready)await new Promise(r=>setTimeout(r,4000));
  }
  assert(ready);
  stage="protected_entry_html"; const entry=await request(access);
  assert.equal(entry.status,200); assert.match(entry.headers.get("content-security-policy")??"",/script-src 'nonce-/);
  assert.equal(entry.headers.get("referrer-policy"),"no-referrer"); assert((await entry.text()).includes("乾坤福田測試入口"));
  stage="anonymous"; assert.equal((await request(state)).status,401);
  const headers={"content-type":"application/json",origin:farm,"sec-fetch-site":"same-origin"};
  const claim=(input,extra={})=>request(access,{method:"POST",headers:{...headers,...extra},body:JSON.stringify({ticket:input})});
  stage="foreign_origin_does_not_consume"; assert.equal((await claim(ticket,{origin:"https://not-the-allowed-origin.invalid"})).status,403);
  stage="wrong_ticket"; assert.equal((await claim("z".repeat(43))).status,401);
  stage="durable_concurrent_claim"; let cookie, browser;
  try {
    const attempt=await Promise.all([claim(ticket),claim(ticket)]); const codes=attempt.map(r=>r.status).sort();
    stage+=":"+codes.join(","); const winner=attempt.find(r=>r.status===200);
    cookie=winner?.headers.get("set-cookie")?.split(";")[0];
    assert.deepEqual(codes,[200,409]); assert.deepEqual(await winner.json(),{ready:true});
    assert.match(winner.headers.get("set-cookie")??"",/; Path=\/; Secure; HttpOnly; SameSite=Strict/);
    assert(cookie?.startsWith("__Host-farm-oh="));
    stage="replay_while_session_active"; assert.equal((await claim(ticket)).status,409);
    stage="cookie_only_playwright";
    browser=await chromium.launch({headless:true,args:pack.args,executablePath:await pack.executablePath(),timeout:22000});
    const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:"block"});
    await context.addCookies([{url:farm,name:"__Host-farm-oh",value:cookie.slice("__Host-farm-oh=".length),httpOnly:true,sameSite:"Strict",secure:true}]);
    await context.route("**/*",route=>new URL(route.request().url()).origin===farm?route.continue({headers:{...route.request().headers(),...oidc}}):route.abort());
    const page=await context.newPage(); const waiting=page.waitForResponse(r=>new URL(r.url()).pathname===state&&r.request().method()==="GET",{timeout:30000}); waiting.catch(()=>{});
    const main=await page.goto(farm+"/",{waitUntil:"domcontentloaded",timeout:20000}); assert.equal(main.status(),200);
    const game=await waiting; stage+=":"+game.status(); assert.equal(game.status(),200);
    const g=await game.json(); assert.equal(g.player.userId,e.FARM_V2_TEST_ACTOR_ID); assert.deepEqual(g.lands.map(a=>a.landId),[1,2,3,4,5,6]);
    assert.equal(await page.evaluate(()=>document.cookie.includes("__Host-farm-oh")),false);
    await page.locator('button[data-farm-plot="2"]').click({timeout:12000});
    await page.locator(".farm-v2-field-dialog .farm-v2-field-card").waitFor({state:"visible",timeout:10000});
  } finally {
    await browser?.close().catch(()=>{});
    if(cookie) {
      const logout=await request(session,{method:"POST",headers:{...headers,cookie},body:JSON.stringify({action:"revoke"})});
      assert.equal(logout.status,200); assert((await logout.json()).revoked);
      const replay=await request(state,{headers:{cookie}}); assert([401,403].includes(replay.status));
    }
  }
  console.log("OH_TICKET_PASS isolated_core real_parallel=200,409 repeat=409 cookie_only_state=200 panel=pass logout_replay=denied anonymous=401 wrong_origin=403 release_ticket_unused");
}
try{await run();}catch{console.error("OH_TICKET_FAIL stage="+stage);process.exitCode=1;}