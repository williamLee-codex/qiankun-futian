import assert from "node:assert/strict";import {getVercelOidcToken} from "@vercel/oidc";
const e=process.env, p="/api/farm/v2/terrace/fixed-grid", C="https://farm-v2-test-core-20261216-r4kvz0i8s-williamlee-codexs-projects.vercel.app", F="https://farm-v2-integration-release-c6f3778-3g8drbggy.vercel.app",a="27c600af-0d47-402f-bcb8-ad34679a2acc";let s="guard";
try{
assert.equal(e.VERCEL_ENV,"preview");assert.equal(e.VERCEL_TARGET_ENV,"fixed664-qa");assert.equal(e.VERCEL_PROJECT_ID,"prj_yHLoOaazys2QKouxgRwWox4czYRy");assert.equal(e.VERCEL_GIT_COMMIT_REF,"xiaowei/farm-v2-oh-fixed664-custom-env-canary-20261217");assert.notEqual(a,e.FARM_V2_TEST_ACTOR_ID);assert(Date.now()<Date.parse("2026-12-17T06:58:00Z"));
const oidc={"x-vercel-trusted-oidc-idp-token":await getVercelOidcToken()};const send=(url,init={})=>fetch(url,{...init,headers:{...oidc,...init.headers},redirect:"error",cache:"no-store",signal:AbortSignal.timeout(20000)});const core=(route,b)=>send(C+"/api/replit/farm-v2/"+route,{method:"POST",headers:{"x-farm-v2-shared-secret":e.FARM_V2_BRIDGE_SHARED_SECRET,"content-type":"application/json"},body:JSON.stringify(b)});
s="health";const ready=await send(F+"/api/healthz/ready");s+=":"+ready.status; if(!ready.ok){const x=await ready.text();s+=":"+(x.includes("TRUSTED_SOURCES_ENVIRONMENT_MISMATCH")?"OIDC_ENV_MISMATCH":(x.includes("FARM_ORIGIN_NOT_ALLOWED")?"APP_ORIGIN":"OTHER"));}assert.equal(ready.status,200);
s="anon";const anon=await send(F+p);s+=":"+anon.status;assert.equal(anon.status,401);
s="issue";const f=await core("preview-fixture",{});s+=":"+f.status;assert.equal(f.status,200);const launch=(await f.json()).launchToken;
s="exchange";const session=await core("session",{action:"exchange",launchToken:launch});s+=":"+session.status;assert.equal(session.status,200);const b=await session.json();assert.equal(b.userId,a);const token=b.sessionToken;
try{
s="identity";const i=await core("identity",{launchToken:token});assert.equal(i.status,200);assert.equal((await i.json()).userId,a);
s="farm_state";const state=await send(F+"/api/farm/v2/state",{headers:{authorization:"Bearer "+token}});s+=":"+state.status;assert.equal(state.status,200);assert.equal((await state.json()).player.userId,a);
s="grid_staged";const grid=await send(F+p,{headers:{authorization:"Bearer "+token}});const data=await grid.json();const error=/^[A-Z0-9_]{1,60}$/.test(data?.error??"")?data.error:"NONE";s+=":"+grid.status+":"+error;assert.equal(grid.status,503);assert.equal(error,"FARM_TERRACE_GRID_NOT_READY");assert.equal(Array.isArray(data.tiles),false);
const bad=await send(F+p,{method:"POST",headers:{authorization:"Bearer "+token}});assert.equal(bad.status,404);
}finally{assert.equal((await core("session",{action:"revoke",launchToken:token})).status,200);}
console.log("FIXED664_CUSTOM_ENV_PASS state=200 authorized=503/FARM_TERRACE_GRID_NOT_READY anonymous=401 writes=404 test_actor=true session_revoked=true");
}catch{console.error("FIXED664_CUSTOM_ENV_FAIL "+s);process.exitCode=1;}