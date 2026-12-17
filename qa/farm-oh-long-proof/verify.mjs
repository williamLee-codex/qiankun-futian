
import assert from "node:assert/strict"; import {createHmac} from "node:crypto"; import {getVercelOidcToken} from "@vercel/oidc"; import pack from "@sparticuz/chromium"; import {chromium} from "playwright-core";
const e=process.env,F="https://farm-v2-integration-release-c6f3778-li4hm608u.vercel.app",C="https://farm-v2-test-core-20261216-4latylphx-williamlee-codexs-projects.vercel.app", expires=Date.parse("2026-12-17T05:16:42.470Z"); let stage="guard";
try{
assert.equal(e.VERCEL_ENV,"preview");assert.equal(e.VERCEL_PROJECT_ID,"prj_yHLoOaazys2QKouxgRwWox4czYRy");assert.equal(e.VERCEL_GIT_COMMIT_REF,"xiaowei/farm-v2-oh-long-proof-20261217");assert(expires-Date.now()>60*60000);
const oidc={"x-vercel-trusted-oidc-idp-token":await getVercelOidcToken()};const t=createHmac("sha256",e.FARM_V2_BRIDGE_SHARED_SECRET).update("farm-oh-neon-preview-20261217-v1:3:"+expires).digest("base64url");
const path="/api/oh/access",session="/api/farm/v2/session",state="/api/farm/v2/state";
const raw=(h,p,init={})=>fetch(h+p,{...init,headers:{...oidc,...init.headers},redirect:"error",signal:AbortSignal.timeout(16000)});
stage="ready";let ready=false;for(let i=0;i<25&&!ready;i++){ready=(await raw(F,"/api/healthz/ready").catch(()=>null))?.status===200;if(!ready)await new Promise(r=>setTimeout(r,4000));} assert(ready);
stage="claim";const claim=()=>raw(F,path,{method:"POST",headers:{origin:F,"content-type":"application/json"},body:JSON.stringify({ticket:t})});const grant=await claim();stage+=":"+grant.status;assert.equal(grant.status,200);assert.deepEqual(await grant.json(),{ready:true});
const kv=grant.headers.getSetCookie().map(v=>v.split(";")[0]).map(v=>[v.split("=")[0],v.slice(v.indexOf("=")+1)]);
assert.equal(kv.length,2);assert(grant.headers.getSetCookie().every(v=>Number(v.match(/Max-Age=(\d+)/)?.[1])>=3600&&v.includes("HttpOnly")));
stage="ticket-replay";assert.equal((await claim()).status,409);
const K=Object.fromEntries(kv);const old=K["__Host-farm-oh"];const br=await chromium.launch({args:pack.args,executablePath:await pack.executablePath(),headless:true});
try{
const ctx=await br.newContext({serviceWorkers:"block"});await ctx.route("**/*",r=>new URL(r.request().url()).origin===F?r.continue({headers:{...r.request().headers(),...oidc}}):r.abort());await ctx.addCookies(kv.map(([name,value])=>({url:F,name,value,httpOnly:true,secure:true,sameSite:"Strict"})));
const p=await ctx.newPage();const check=async (go)=>{const watch=p.waitForResponse(r=>new URL(r.url()).pathname===state&&r.request().method()==="GET",{timeout:28000});watch.catch(()=>{});await go();const result=await watch;stage+=":"+result.status();assert.equal(result.status(),200);assert.equal((await result.json()).player.userId,e.FARM_V2_TEST_ACTOR_ID);assert.equal(await p.evaluate(()=>document.cookie.includes("__Host-farm-oh")),false);};
stage="first-open";await check(()=>p.goto(F+"/"));stage="reload";await check(()=>p.reload());stage="revoke-native-only";
assert.equal((await raw(C,"/api/replit/farm-v2/session",{method:"POST",headers:{"content-type":"application/json","x-farm-v2-shared-secret":e.FARM_V2_BRIDGE_SHARED_SECRET},body:JSON.stringify({action:"revoke",launchToken:old})})).status,200);
stage="fresh-reentry-single";const initial=kv.map(([n,v])=>n+"="+v).join("; ");const result=await raw(F,session,{headers:{cookie:initial}});stage+=":"+result.status;assert.equal(result.status,200);for(const h of result.headers.getSetCookie()){const p=h.split(";")[0];await ctx.addCookies([{url:F,name:p.split("=")[0],value:p.slice(p.indexOf("=")+1),httpOnly:true,secure:true,sameSite:"Strict"}]);}stage="fresh-reentry-browser";await check(()=>p.reload());assert.notEqual((await ctx.cookies()).find(c=>c.name==="__Host-farm-oh").value,old);
stage="new-page";const another=await ctx.newPage();const aw=another.waitForResponse(r=>new URL(r.url()).pathname===state&&r.request().method()==="GET",{timeout:28000});aw.catch(()=>{});await another.goto(F+"/");assert.equal((await aw).status(),200);
const roster=await ctx.request.get(F+"/api/farm/v2/friends",{headers:oidc});const rb=await roster.json().catch(()=>({})); console.log("OH_ROSTER "+roster.status()+" "+(/^[A-Z0-9_]{1,80}$/.test(rb.error??"")?rb.error:"NONE"));stage="logout";const now=(await ctx.cookies()).filter(c=>c.name.startsWith("__Host-farm-oh")).map(c=>c.name+"="+c.value).join("; ");const answer=await raw(F,session,{method:"POST",headers:{"content-type":"application/json",origin:F,cookie:now},body:JSON.stringify({action:"revoke"})});assert.equal(answer.status,200);assert.equal((await raw(F,state,{headers:{cookie:now}})).status,401);
}finally{await br.close();}
console.log("OH_LONG_PASS cookie_60min_plus reload same_actor native_revoked_reentry multipage logout_denied");
}catch{console.error("OH_LONG_FAIL "+stage);process.exitCode=1;}
